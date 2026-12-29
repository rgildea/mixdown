import { expect, type Browser, type Locator, type Page, type Request } from "@playwright/test";
import { signIn } from "./mailpit";
import { DEV } from "./users";
import { createHash } from "node:crypto";
import { addTrack, openAddTrack, PROJECT_URL } from "./projects";
import { adminShareToken, isCreateUploadUrl, isFinishUpload, replayAction, type ActionCall } from "./tamper";

// Shared by the share-link specs (client-share.spec.ts and client-share.serial.spec.ts).

/** Request headers minus the cookie, so a replay carries the replaying browser's session instead. */
export const withoutCookie = (h: Record<string, string>) =>
  Object.fromEntries(Object.entries(h).filter(([k]) => k.toLowerCase() !== "cookie"));

export function wav(seconds: number): Buffer {
  const data = 44100 * 4 * seconds;
  const b = Buffer.alloc(44 + data);
  b.write("RIFF", 0); b.writeUInt32LE(36 + data, 4); b.write("WAVE", 8);
  b.write("fmt ", 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(44100, 24); b.writeUInt32LE(44100 * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(data, 40);
  return b;
}

/** The project page's Share dialog (#463), opened from the header's Share button if it isn't open already. */
export async function openShare(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Share with your client" });
  if (!(await dialog.isVisible())) await page.getByRole("button", { name: /^Share(, link on)?$/ }).click();
  await expect(dialog).toBeVisible();
  return dialog;
}

/**
 * Presses Create link in an open Share dialog. On a first share (#427) it answers "Get paid before files go out?"
 * with No first (Listen only, the default), as the button is disabled until it's answered.
 */
export async function createLinkIn(panel: Locator) {
  const no = panel.getByRole("group", { name: "Get paid before files go out?" }).getByRole("button", { name: "No" });
  if ((await no.getAttribute("aria-pressed")) !== "true") await no.click();
  await panel.getByRole("button", { name: "Create link" }).click();
}

/** Revoke link… in an open Share dialog, then the app's own confirm (#619). Waits for the empty slot. */
export async function revokeIn(page: Page, panel: Locator) {
  await panel.getByRole("button", { name: "Revoke link…" }).click();
  const confirm = page.getByRole("dialog", { name: "Revoke this link?" });
  await confirm.getByRole("button", { name: "Revoke link" }).click();
  await expect(confirm).toBeHidden();
  await expect(panel.getByRole("button", { name: "Create link" })).toBeVisible();
}

/** Closes the Share dialog with Done. */
export async function closeShare(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Share with your client" });
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
}

/**
 * On a project page (a track selected or not): create the project's share link (#20: links belong to projects), and
 * stay on that page, the Share dialog closed. Returns the project page's URL (no track selected) and id, and the share path.
 */
export async function createProjectLink(page: Page) {
  const here = page.url();
  const projectUrl = new URL(here).origin + new URL(here).pathname;
  expect(projectUrl).toMatch(PROJECT_URL);
  await expect(page.getByTestId("share-icon")).toHaveCount(1);
  const panel = await openShare(page);
  await createLinkIn(panel);
  const field = panel.getByLabel("Share link");
  await expect(field).toHaveValue(/\/s\//);
  const sharePath = new URL(await field.inputValue()).pathname;
  await closeShare(page);
  await expect(page.getByRole("button", { name: "Share, link on" })).toBeVisible();
  await expect(page.getByTestId("share-dot")).toHaveCount(1);
  await expect(page.getByTestId("share-icon")).toHaveCount(0);
  return { projectUrl, projectId: projectUrl.split("/").pop()!, sharePath };
}

/** Opens the project page and revokes its share link (through the confirm), then closes the dialog. */
export async function revokeProjectLink(page: Page, projectUrl: string) {
  await page.goto(projectUrl);
  const panel = await openShare(page);
  await revokeIn(page, panel);
  await panel.getByRole("button", { name: "Cancel" }).click();
  await expect(panel).toBeHidden();
  // The button no longer says a link is live, in its name or with the dot: the share icon is back (#542).
  await expect(page.getByRole("button", { name: "Share", exact: true })).toBeVisible();
  await expect(page.getByTestId("share-dot")).toHaveCount(0);
  await expect(page.getByTestId("share-icon")).toHaveCount(1);
}

type MixFile = { name: string; mimeType: string; buffer: Buffer };
export const CLIENT_MIX: MixFile = { name: "client mix.wav", mimeType: "audio/wav", buffer: wav(6) };

/**
 * Engineer adds a track (in a new project) and creates the project's share link. Returns the track's URL (its project
 * page with it selected, #246), the project page URL and id, and the share path. Leaves the engineer on the track.
 *
 * A seed (#445): the same Server Actions the forms call, with the same arguments, and the same PUT to storage, but
 * without the forms (about 1 s less per test). The first call in a worker for each file goes through the forms
 * (`engineerSharesByHand`) and records those calls: their ids (which change with each build) and what the browser
 * read from that file: its waveform and its header's details (#986). The upload itself is tested through the forms in
 * upload*.spec.ts and others.
 */
export async function engineerShares(page: Page, title: string, file: MixFile = CLIENT_MIX) {
  const fileKey = `${file.name}:${file.buffer.length}`;
  if (seedCalls.size < 5 || !fileReads.has(fileKey)) {
    const recorded = recordSeedCalls(page);
    const shared = await engineerSharesByHand(page, title, file);
    recorded.stop();
    for (const [name, call] of recorded.calls) seedCalls.set(name, call);
    // Only a measured waveform: a scan that didn't finish in time records by hand again next call.
    if (recorded.read?.waveform != null) fileReads.set(fileKey, recorded.read);
    return shared;
  }
  await signIn(page, DEV);
  const origin = new URL(page.url()).origin;
  const act = async <T>(name: SeedAction, args: unknown[]) => {
    const result = (await replayAction(page.request, seedCalls.get(name)!, args)) as { ok: boolean; error?: string } & T;
    if (!result?.ok) throw new Error(`seed: ${name} failed: ${JSON.stringify(result)}`);
    return result;
  };
  const { projectId } = await act<{ projectId: string }>("createProject", [
    { title: `Project ${Date.now()}`, artist: "The Testers", clientName: "C.S." },
  ]);
  const { trackId } = await act<{ trackId: string }>("createTrack", [{ projectId, title }]);
  const size = file.buffer.length;
  const sha256 = createHash("sha256").update(file.buffer).digest("hex");
  const target = await act<{ url: string; key: string; contentType: string; checksum: string }>("createUploadUrl", [
    { trackId, filename: file.name, size, sha256 },
  ]);
  const put = await fetch(target.url, {
    method: "PUT",
    headers: { "content-type": target.contentType, "x-amz-checksum-sha256": target.checksum },
    body: new Uint8Array(file.buffer),
  });
  if (!put.ok) throw new Error(`seed: PUT failed: ${put.status} ${await put.text()}`);
  await act("finishUpload", [
    { trackId, key: target.key, filename: file.name, size, sha256, ...fileReads.get(fileKey) },
  ]);
  await act("createShareLink", [projectId]);
  const sharePath = `/s/${await adminShareToken(projectId)}`;
  const projectUrl = `${origin}/projects/${projectId}`;
  const trackUrl = `${projectUrl}?track=${trackId}`;
  await page.goto(trackUrl);
  await expect(page.getByRole("button", { name: "Share, link on" })).toBeVisible();
  return { trackUrl, projectUrl, projectId, sharePath };
}

/** `engineerShares` through the forms: New project, Add track with its upload, and the Share dialog. */
export async function engineerSharesByHand(page: Page, title: string, file: MixFile = CLIENT_MIX) {
  await signIn(page, DEV);
  await openAddTrack(page, { artist: "The Testers", client: "C.S." });
  await addTrack(page, title, file, { timeout: 60_000 });
  const trackUrl = page.url();
  return { trackUrl, ...(await createProjectLink(page)) };
}

type SeedAction = "createProject" | "createTrack" | "createUploadUrl" | "finishUpload" | "createShareLink";
/** This worker's recorded calls of the seed's Server Actions, and what the browser read from each file (`engineerShares`). */
const seedCalls = new Map<SeedAction, ActionCall>();
type FileRead = { waveform: unknown; fileInfo: unknown };
const fileReads = new Map<string, FileRead>();

/** Records the seed's Server Action calls `page` makes from here on (sent as usual), told apart by their arguments. */
function recordSeedCalls(page: Page) {
  const calls = new Map<SeedAction, ActionCall>();
  const recorded = { calls, read: undefined as FileRead | undefined, stop: () => page.off("request", onRequest) };
  const onRequest = (r: Request) => {
    if (r.method() !== "POST" || !r.headers()["next-action"]) return;
    let args: unknown;
    try {
      args = JSON.parse(r.postData() ?? "");
    } catch {
      return;
    }
    if (!Array.isArray(args)) return;
    const a = args[0] as Record<string, unknown>;
    const name: SeedAction | null =
      typeof a === "string" ? "createShareLink"
      : !a || typeof a !== "object" ? null
      : "clientName" in a ? "createProject"
      : isFinishUpload(a) ? "finishUpload"
      : isCreateUploadUrl(a) ? "createUploadUrl"
      : "projectId" in a && "title" in a ? "createTrack"
      : null;
    if (!name) return;
    recorded.calls.set(name, { url: r.url(), headers: r.headers() });
    if (name === "finishUpload") recorded.read = { waveform: a.waveform, fileInfo: a.fileInfo };
  };
  page.on("request", onRequest);
  return recorded;
}

export async function clientPage(browser: Browser) {
  const ctx = await browser.newContext(); // no cookies: a stranger's browser
  return { ctx, page: await ctx.newPage() };
}

/**
 * From the next page load on, shows pages `ms` before React runs on them, as on a slow phone (#967, #998). Next runs the
 * scripts in `__next_s` first, so a list that takes `ms` to run holds back hydration alone.
 */
export async function holdHydration(page: Page, ms: number) {
  await page.addInitScript((wait) => {
    const slow = Object.assign([0], { reduce: () => new Promise((done) => setTimeout(done, wait)) });
    Object.assign(self, { __next_s: slow });
  }, ms);
}

/**
 * Passes the content check (#24: an MP3 starts with an ID3 tag) but isn't audio, so the browser can't decode it:
 * the upload succeeds without a waveform.
 */
export function unscannableMp3(bytes = 300_000) {
  const tag = Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0]); // "ID3", v2.4, empty
  return { name: "rough.mp3", mimeType: "audio/mpeg", buffer: Buffer.concat([tag, Buffer.alloc(bytes, 1)]) };
}

/** WAV header for `dataBytes` of PCM. */
export function wavHeader(dataBytes: number, channels: number, sampleRate: number, bits: number): Buffer {
  const block = (channels * bits) / 8;
  const b = Buffer.alloc(44);
  b.write("RIFF", 0); b.writeUInt32LE(36 + dataBytes, 4); b.write("WAVE", 8);
  b.write("fmt ", 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(channels, 22);
  b.writeUInt32LE(sampleRate, 24); b.writeUInt32LE(sampleRate * block, 28); b.writeUInt16LE(block, 32); b.writeUInt16LE(bits, 34);
  b.write("data", 36); b.writeUInt32LE(dataBytes, 40);
  return b;
}
