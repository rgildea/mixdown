import { expect, type Browser, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { DEV } from "./users";
import { openAddTrack, PROJECT_URL, TRACK_URL } from "./projects";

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

/**
 * On a project page (a track selected or not): create the project's share link (#20: links belong to projects), and
 * stay on that page. Returns the project page's URL (no track selected) and id, and the share path.
 */
export async function createProjectLink(page: Page) {
  const here = page.url();
  const projectUrl = new URL(here).origin + new URL(here).pathname;
  expect(projectUrl).toMatch(PROJECT_URL);
  const panel = page.getByRole("region", { name: "Share with client" });
  await panel.getByRole("button", { name: "Create share link" }).click();
  const field = panel.getByLabel("Share link");
  await expect(field).toHaveValue(/\/s\//);
  const sharePath = new URL(await field.inputValue()).pathname;
  return { projectUrl, projectId: projectUrl.split("/").pop()!, sharePath };
}

/** Opens the project page and revokes its share link (accepting the confirm). */
export async function revokeProjectLink(page: Page, projectUrl: string) {
  await page.goto(projectUrl);
  const panel = page.getByRole("region", { name: "Share with client" });
  page.once("dialog", (d) => d.accept());
  await panel.getByRole("button", { name: "Revoke" }).click();
  await expect(panel.getByRole("button", { name: "Create share link" })).toBeVisible();
}

/**
 * Engineer adds a track (in a new project) and creates the project's share link. Returns the track's URL (its project
 * page with it selected, #246), the project page URL and id, and the share path. Leaves the engineer on the track.
 */
export async function engineerShares(page: Page, title: string) {
  await signIn(page, DEV);
  await openAddTrack(page, { artist: "The Testers", client: "C.S." });
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Mix").setInputFiles({ name: "client mix.wav", mimeType: "audio/wav", buffer: wav(6) });
  await page.getByRole("button", { name: "Add track and upload" }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 30_000 });
  const trackUrl = page.url();
  return { trackUrl, ...(await createProjectLink(page)) };
}

export async function clientPage(browser: Browser) {
  const ctx = await browser.newContext(); // no cookies: a stranger's browser
  return { ctx, page: await ctx.newPage() };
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
