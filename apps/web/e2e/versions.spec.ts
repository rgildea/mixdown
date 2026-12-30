import { expect, test, type Page, type Route } from "@playwright/test";
import { SWAP_LOCK_MS } from "../src/lib/deck-rules";
import { signIn } from "./mailpit";
import { createProjectLink, unscannableMp3 } from "./share";
import { adminAddVersion, adminSql, tamperAction, isFinishUpload, recordActions, replayAction, postedTo, expectOriginRefused } from "./tamper";
import { DEV } from "./users";
import { untilAudioHolds } from "./loudness-helpers";
import { addTrack, openAddTrack, uploadNextVersion } from "./projects";

// Uploading v2, v3… of a track (#113). The latest version plays on the track page and the share link, and
// the version picker switches between them (#87).
// Each test here sets up its own tracks, so none depends on another: Playwright spreads them over the workers
// instead of running the whole file on one, which would leave that worker finishing alone (#446).
test.describe.configure({ mode: "parallel" });

function wav(seconds: number): Buffer {
  const data = 44100 * 4 * seconds;
  const b = Buffer.alloc(44 + data);
  b.write("RIFF", 0); b.writeUInt32LE(36 + data, 4); b.write("WAVE", 8);
  b.write("fmt ", 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(44100, 24); b.writeUInt32LE(44100 * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(data, 40);
  return b;
}

/** Signs in, creates a track with a v1 (4 seconds unless given), and returns its id. */
async function trackWithV1(page: Page, title = `Versions ${Date.now()}`, seconds = 4) {
  await signIn(page, DEV);
  await openAddTrack(page);
  return addTrack(page, title, { name: "first mix.wav", mimeType: "audio/wav", buffer: wav(seconds) });
}

/** The project page with this track selected (its project read by admin SQL), plus any extra query. */
const trackPage = (trackId: string, query = "") =>
  `/projects/${adminSql(`select project_id from public.tracks where id = '${trackId}'`).trim()}?track=${trackId}${query}`;
const versionRegion = (page: Page) => page.getByRole("region", { name: "Mix" });
// A single's Upload button, its progress and errors sit in its player (#246).
const versionPanel = versionRegion;

async function uploadVersion(page: Page, n: number, name: string, seconds: number) {
  await uploadNextVersion(page, n, { name, mimeType: "audio/wav", buffer: wav(seconds) });
}

const duration = (page: Page) => page.locator("audio").evaluate((a: HTMLAudioElement) => a.duration);

test("upload v1, then v2 from the project page: it and the share link play v2", async ({ page, browser }) => {
  await trackWithV1(page);
  await expect(versionRegion(page)).toContainText("first mix");
  await expect(versionRegion(page)).toContainText("v1");

  await uploadVersion(page, 2, "second mix.wav", 7);
  await expect(versionRegion(page)).toContainText("second mix", { timeout: 30_000 });
  await expect(versionRegion(page)).toContainText("v2");
  await expect.poll(() => duration(page), { timeout: 15_000 }).toBeCloseTo(7, 0); // the player has the new file
  await expect(versionPanel(page).getByRole("button", { name: "Upload v3" })).toBeVisible();

  // A fresh load says the same (not just client state).
  await page.reload();
  await expect(versionRegion(page)).toContainText("second mix");

  // The client, on the share link, hears v2 and sees no upload controls.
  const { sharePath } = await createProjectLink(page);
  const ctx = await browser.newContext();
  const client = await ctx.newPage();
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);
  // The client sees the version's name (#131), never its file name.
  await expect(versionRegion(client)).toContainText("second mix");
  await expect(versionRegion(client)).not.toContainText(".wav");
  await expect(versionRegion(client)).toContainText("v2");
  await expect.poll(() => duration(client), { timeout: 15_000 }).toBeCloseTo(7, 0);
  await expect(client.getByText(/Upload/)).toHaveCount(0);
  await ctx.close();
});

test("comments stay with the version they were left on", async ({ page }) => {
  await trackWithV1(page);
  await page.getByLabel("Comment", { exact: true }).fill("On v1");
  const name = page.getByLabel("Your name");
  if (await name.isVisible()) await name.fill("R.G."); // the dev user may have no profile name yet
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.getByText("On v1")).toBeVisible();

  await uploadVersion(page, 2, "second mix.wav", 3);
  await expect(versionRegion(page)).toContainText("v2", { timeout: 30_000 });
  await expect(page.getByText("On v1")).toHaveCount(0);
});

test("two uploads that claim the same number: the second is told, and Try again saves it as the next one", async ({ page }) => {
  const trackId = await trackWithV1(page);
  // Just before this upload finishes, another one saves v2.
  let raced = false;
  await page.route("**/*", async (route) => {
    const req = route.request();
    if (!raced && req.method() === "POST" && req.headers()["next-action"] && (req.postData() ?? "").includes('"key"')) {
      raced = true;
      await adminAddVersion(DEV, trackId, 2);
    }
    return route.fallback();
  });
  await uploadVersion(page, 2, "mine.wav", 3);
  await expect(page.getByText("Another version of this track was saved as v2 at the same time.")).toBeVisible({ timeout: 30_000 });
  await expect(versionPanel(page).getByRole("button", { name: /^Upload v3 of / })).toBeVisible(); // the number it will get
  await versionPanel(page).getByRole("button", { name: "Try again" }).click();
  await expect(versionRegion(page)).toContainText("mine", { timeout: 30_000 });
  await expect(versionRegion(page)).toContainText("v3");
});

test("finishUpload refuses a key that skips ahead of the track's next number", async ({ page }) => {
  await trackWithV1(page);
  await tamperAction(page, isFinishUpload, (a) => ({ ...a, key: String(a.key).replace("/v2-", "/v9-") }));
  await uploadVersion(page, 2, "skip.wav", 1);
  await expect(versionPanel(page).getByText("Invalid upload.")).toBeVisible({ timeout: 30_000 });
  await expect(versionPanel(page).getByRole("button", { name: "Try again" })).toHaveCount(0); // not retryable
  await page.reload();
  await expect(versionRegion(page)).toContainText("first mix");
});

test("a lost finish response for v2 can be retried without a v3", async ({ page }) => {
  await trackWithV1(page);
  let loseOnce = true;
  await page.route("**/*", async (route) => {
    const req = route.request();
    if (loseOnce && req.method() === "POST" && req.headers()["next-action"] && (req.postData() ?? "").includes('"key"')) {
      loseOnce = false;
      await route.fetch(); // the server saves v2…
      return route.abort("connectionreset"); // …but the browser never hears back
    }
    return route.fallback();
  });
  await uploadVersion(page, 2, "retried.wav", 1);
  await expect(page.getByText("Couldn't reach the server.")).toBeVisible({ timeout: 30_000 });
  await versionPanel(page).getByRole("button", { name: "Try again" }).click(); // re-sends the finish, same key
  await expect(versionRegion(page)).toContainText("retried", { timeout: 30_000 });
  await expect(versionRegion(page)).toContainText("v2");
  await expect(versionPanel(page).getByRole("button", { name: "Upload v3" })).toBeVisible(); // no v3 was saved
});

// --- Switching versions (#87) ---

// The picker is a dropdown (#142): a button naming the selected version that opens a listbox, newest first.
const picker = (page: Page) => page.getByRole("button", { name: /^Mix version/ });
const versionList = (page: Page) => page.getByRole("listbox", { name: "Mix version" });
async function choose(page: Page, n: number) {
  await picker(page).click();
  await versionList(page).getByRole("option", { name: new RegExp(`^v${n}\\b`) }).click();
  await expect(versionList(page)).toHaveCount(0); // picking closes it
}
const audioState = (page: Page) =>
  page.locator("audio").evaluate((a: HTMLAudioElement) => ({ at: a.currentTime, duration: a.duration, paused: a.paused }));

async function comment(page: Page, body: string) {
  await page.getByLabel("Comment", { exact: true }).fill(body);
  const name = page.getByLabel("Your name");
  if (await name.isVisible()) await name.fill("R.G."); // the dev user may have no profile name yet
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.getByRole("region", { name: "Comments" }).getByText(body)).toBeVisible();
}

async function seekTo(page: Page, seconds: number) {
  await page.locator("audio").evaluate((a: HTMLAudioElement, s) => (a.currentTime = s), seconds);
  await expect.poll(async () => (await audioState(page)).at).toBeCloseTo(seconds, 0);
}

test("switching versions keeps the playhead and shows that version's waveform and comments", async ({ page, browser }) => {
  const trackId = await trackWithV1(page, `Switch ${Date.now()}`, 40);
  await expect(picker(page)).toHaveCount(0); // one version: no picker
  await comment(page, "Note on v1");
  await uploadVersion(page, 2, "second mix.wav", 45);
  await expect(versionRegion(page)).toContainText("second mix", { timeout: 30_000 });
  await comment(page, "Note on v2");

  // v2 (the latest) is selected; the menu lists both, newest first. Each is named after its file, so no file line
  // repeats it, and both were uploaded today, so each shows its time (#700).
  await expect(picker(page)).toHaveAccessibleName(/^Mix version: v2\b/);
  await picker(page).click();
  await expect(versionList(page).getByRole("option")).toHaveText([/^v2second mix(?!\.wav).*\d\d:\d\d$/, /^v1first mix(?!\.wav).*\d\d:\d\d$/]);
  await expect(versionList(page).getByRole("option", { name: /^v2/ })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape"); // closes without switching, focus back on the button
  await expect(versionList(page)).toHaveCount(0);
  await expect(picker(page)).toBeFocused();
  await picker(page).click(); // focus leaving the list any other way closes it too
  await expect(versionList(page)).toBeFocused();
  await page.getByLabel("Comment", { exact: true }).focus();
  await expect(versionList(page)).toHaveCount(0);
  await page.getByLabel("Comment", { exact: true }).press("Escape");
  await expect(picker(page)).toHaveAccessibleName(/^Mix version: v2\b/);
  const v2Id = await versionRegion(page).getAttribute("data-version-id");

  // At 0:30 on v2, pick v1: same spot, v1's audio, waveform and comments. No page reload.
  await expect.poll(async () => (await audioState(page)).duration, { timeout: 15_000 }).toBeCloseTo(45, 0);
  await page.evaluate(() => ((window as unknown as { marker: number }).marker = 1)); // gone if the page reloads
  await seekTo(page, 30);
  await choose(page, 1);
  await expect(page).toHaveURL(new RegExp(`\\?track=${trackId}&v=1$`));
  await expect(versionRegion(page)).toContainText("first mix");
  await expect(versionRegion(page)).not.toHaveAttribute("data-version-id", v2Id!);
  await expect.poll(async () => (await audioState(page)).duration, { timeout: 15_000 }).toBeCloseTo(40, 0);
  await expect.poll(async () => (await audioState(page)).at).toBeCloseTo(30, 0);
  expect((await audioState(page)).paused).toBe(true); // paused stays paused
  await expect(page.getByTestId("waveform")).toHaveAttribute("data-ready", "true");
  const comments = page.getByRole("region", { name: "Comments" });
  await expect(comments.getByText("Note on v1", { exact: true })).toBeVisible();
  await expect(comments.getByText("Note on v2")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { marker?: number }).marker)).toBe(1);

  // Playing carries over too, and a position past the shorter version's end stops at its end.
  await choose(page, 2);
  await expect.poll(async () => (await audioState(page)).duration, { timeout: 15_000 }).toBeCloseTo(45, 0);
  await page.locator("audio").evaluate((a: HTMLAudioElement) => a.play());
  await expect.poll(async () => (await audioState(page)).paused).toBe(false);
  await choose(page, 1);
  await expect.poll(async () => (await audioState(page)).duration, { timeout: 15_000 }).toBeCloseTo(40, 0);
  await expect.poll(async () => (await audioState(page)).paused).toBe(false); // still playing, now v1
  expect((await audioState(page)).at).toBeGreaterThan(29); // from about 0:30, not 0:00
  await page.locator("audio").evaluate((a: HTMLAudioElement) => a.pause());
  await choose(page, 2);
  await expect.poll(async () => (await audioState(page)).duration, { timeout: 15_000 }).toBeCloseTo(45, 0);
  await seekTo(page, 43);
  await page.getByLabel("Comment", { exact: true }).focus(); // an open draft at 0:43…
  await expect(page.getByTestId("draft-pin")).toHaveAttribute("data-at-ms", /^43\d{3}$/);
  await choose(page, 1);
  await expect.poll(async () => (await audioState(page)).duration, { timeout: 15_000 }).toBeCloseTo(40, 0);
  await expect.poll(async () => (await audioState(page)).at).toBeCloseTo(40, 0);
  await expect(page.getByTestId("draft-pin")).toHaveAttribute("data-at-ms", "40000"); // …moves to v1's end
  await page.getByLabel("Comment", { exact: true }).press("Escape");

  // A comment posted on v1 stays on v1.
  await comment(page, "Second note on v1");
  await choose(page, 2);
  await expect(comments.getByText("Note on v2")).toBeVisible();
  await expect(comments.getByText("Second note on v1")).toHaveCount(0);

  // Keyboard only: ↓ opens on the selected version, ↓ moves, Enter picks and focus returns to the button.
  // Park the mouse first: the last click left it where the list opens, and hovering an option highlights it.
  await page.mouse.move(0, 0);
  await picker(page).focus();
  await page.keyboard.press("ArrowDown");
  await expect(versionList(page)).toBeFocused();
  await expect(versionList(page)).toHaveAttribute("aria-activedescendant", /.+/);
  await page.keyboard.press("ArrowDown");
  // Wait for ↓ to land on v1 before Enter: on a busy machine (parallel workers) Enter could arrive first.
  const v1Option = versionList(page).getByRole("option", { name: /^v1\b/ });
  await expect(versionList(page)).toHaveAttribute("aria-activedescendant", (await v1Option.getAttribute("id"))!);
  await page.keyboard.press("Enter");
  await expect(versionList(page)).toHaveCount(0);
  await expect(picker(page)).toBeFocused();
  await expect(picker(page)).toHaveAccessibleName(/^Mix version: v1\b/);
  await expect(page).toHaveURL(new RegExp(`\\?track=${trackId}&v=1$`));
  await expect(versionRegion(page)).toContainText("first mix");

  // ?v=N opens that version; an invalid N opens the latest.
  await page.goto(trackPage(trackId, `&v=1`));
  await expect(versionRegion(page)).toContainText("first mix");
  await expect(comments.getByText("Second note on v1")).toBeVisible();
  for (const bad of ["9", "01", "x"]) {
    await page.goto(trackPage(trackId, `&v=${bad}`));
    await expect(versionRegion(page)).toContainText("second mix");
  }

  // The client, on the share link, can switch too.
  const { sharePath } = await createProjectLink(page);
  const ctx = await browser.newContext();
  const client = await ctx.newPage();
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);
  await expect(picker(client)).toHaveAccessibleName(/^Mix version: v2\b/);
  await choose(client, 1);
  await expect(client).toHaveURL(/[?&]v=1$/);
  await expect(versionRegion(client)).toContainText("first mix");
  await expect.poll(async () => (await audioState(client)).duration, { timeout: 15_000 }).toBeCloseTo(40, 0);
  await expect(client.getByRole("region", { name: "Comments" }).getByText("Note on v1", { exact: true })).toBeVisible();
  await ctx.close();
});

test("A/B flips to the version heard just before, at the same spot; B does too, in the player card outside a text field (#651, #701)", async ({ page }) => {
  await trackWithV1(page, `AB ${Date.now()}`, 20);
  const ab = page.getByTestId("ab");
  await expect(ab).toHaveCount(0); // one version: nothing to flip to
  await uploadVersion(page, 2, "second mix.wav", 20);
  await expect(versionRegion(page)).toContainText("second mix", { timeout: 30_000 });
  await uploadVersion(page, 3, "third mix.wav", 20);
  await expect(versionRegion(page)).toContainText("third mix", { timeout: 30_000 });

  // Before any switch it names the version below the one playing in the picker's order.
  await expect(picker(page)).toHaveAccessibleName(/^Mix version: v3\b/);
  await expect(ab).toHaveAccessibleName("A/B v2");
  // All three last 20 s, so the duration alone can be v2's: a seek on its element just as v3's replaces it is lost (#872).
  await untilAudioHolds(page, 3);
  await expect.poll(async () => (await audioState(page)).duration, { timeout: 15_000 }).toBeCloseTo(20, 0);
  await seekTo(page, 12);
  const v3Id = await versionRegion(page).getAttribute("data-version-id");

  await ab.click();
  await expect(picker(page)).toHaveAccessibleName(/^Mix version: v2\b/);
  await expect(versionRegion(page)).not.toHaveAttribute("data-version-id", v3Id!);
  await expect.poll(async () => (await audioState(page)).at).toBeCloseTo(12, 0);
  await expect(ab).toHaveAccessibleName("A/B v3"); // now names the one left

  await page.keyboard.press("b");
  await expect(picker(page)).toHaveAccessibleName(/^Mix version: v3\b/);
  await expect(versionRegion(page)).toHaveAttribute("data-version-id", v3Id!);
  await expect(ab).toHaveAccessibleName("A/B v2");

  // Nothing focused after a click elsewhere on the page: B is just a key again (#701 X5, WCAG 2.1.4)…
  await page.locator("main h1").click();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("b");
  await expect(picker(page)).toHaveAccessibleName(/^Mix version: v3\b/);
  await expect(ab).toHaveAccessibleName("A/B v2");
  // …but after a click in the card that focuses nothing (its padding; Safari doesn't focus a clicked button), B flips.
  await versionRegion(page).click({ position: { x: 4, y: 4 } }); // the card's padding
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("b");
  await expect(picker(page)).toHaveAccessibleName(/^Mix version: v2\b/);
  await page.keyboard.press("b");
  await expect(picker(page)).toHaveAccessibleName(/^Mix version: v3\b/);
  // Focus moved out of the card since that click: B on <body> no longer counts.
  await page.locator("main").getByRole("link", { name: "Projects" }).focus();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("b");
  await expect(picker(page)).toHaveAccessibleName(/^Mix version: v3\b/);

  // Picking from the menu sets what A/B goes back to as well; typing a "b" in the comment box doesn't flip.
  await choose(page, 1);
  await expect(ab).toHaveAccessibleName("A/B v3");
  const box = page.getByLabel("Comment", { exact: true });
  await box.pressSequentially("bb"); // real key presses, which reach the page's key listener
  await expect(box).toHaveValue("bb");
  await expect(picker(page)).toHaveAccessibleName(/^Mix version: v1\b/);
});

test("two page refreshes close together after a version switch keep the page, the typed comment and ?v= (#878)", async ({ page }) => {
  await trackWithV1(page, `Refresh ${Date.now()}`, 20);
  await uploadVersion(page, 2, "second mix.wav", 20);
  await expect(versionRegion(page)).toContainText("second mix", { timeout: 30_000 });
  await untilAudioHolds(page, 2);
  await page.reload(); // no refresh left over from the upload
  await choose(page, 1);
  await expect(page).toHaveURL(/&v=1$/);
  await untilAudioHolds(page, 1);
  await page.locator("audio").evaluate((a: HTMLAudioElement) => a.play());
  const box = page.getByLabel("Comment", { exact: true });
  await box.fill("Not sent yet");

  let refreshed = 0;
  let pageLoads = 0;
  page.on("request", (r) => r.isNavigationRequest() && r.frame() === page.mainFrame() && pageLoads++);
  // Next can close a refresh's response once it has the page, which the browser reports as a failed request.
  for (const over of ["requestfinished", "requestfailed"] as const)
    page.on(over as "requestfinished", (r) => r.headers()["rsc"] && !r.headers()["next-router-prefetch"] && refreshed++);
  // What two uploads finishing at once do (track-uploads.tsx); real uploads can't be made to finish together every time.
  await page.evaluate(() => {
    const w = window as unknown as { samePage?: true; next: { router: { refresh(): void } } };
    w.samePage = true; // gone after a page load
    const { router } = w.next;
    router.refresh();
    router.refresh();
  });
  await expect.poll(() => refreshed >= 2 || pageLoads > 0).toBe(true);
  await page.waitForTimeout(500); // a page load starts just after the refresh that caused it
  expect(pageLoads).toBe(0);
  await expect(page).toHaveURL(/&v=1$/);
  await expect(box).toHaveValue("Not sent yet");
  await expect(picker(page)).toHaveAccessibleName(/^Mix version: v1\b/);
  expect((await audioState(page)).paused).toBe(false); // a page load would have stopped it
  expect(await page.evaluate(() => (window as unknown as { samePage?: true }).samePage)).toBe(true);
});

test("Back to a track from the next one opens the version its URL names (#878)", async ({ page }) => {
  const trackId = await trackWithV1(page, `Back ${Date.now()}`);
  await uploadVersion(page, 2, "second mix.wav", 3);
  await expect(versionRegion(page)).toContainText("second mix", { timeout: 30_000 });
  const other = `Next track ${Date.now()}`;
  await addTrack(page, other, { name: "other.wav", mimeType: "audio/wav", buffer: wav(3) });
  await page.goto(trackPage(trackId));
  await choose(page, 1);
  await expect(page).toHaveURL(/&v=1$/);
  await comment(page, "On v1"); // refreshes the page
  await page.getByRole("table", { name: "Tracks" }).getByRole("link", { name: other }).click();
  await expect(page).not.toHaveURL(new RegExp(trackId));
  await expect(versionRegion(page)).toContainText("other");
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`track=${trackId}&v=1$`));
  await expect(picker(page)).toHaveAccessibleName(/^Mix version: v1\b/);
  await expect(page.getByRole("region", { name: "Comments" }).getByText("On v1")).toBeVisible();
  await expect.poll(() => duration(page), { timeout: 15_000 }).toBeCloseTo(4, 0);
});

test("the picked version stays on, playing, as others change: a new current one, the newest deleted, then itself deleted (#878)", async ({ page }) => {
  await trackWithV1(page, `Pick stays ${Date.now()}`, 60);
  await uploadVersion(page, 2, "second mix.wav", 2);
  await expect(versionRegion(page)).toContainText("second mix", { timeout: 30_000 });
  await uploadVersion(page, 3, "third mix.wav", 3);
  await expect(versionRegion(page)).toContainText("third mix", { timeout: 30_000 });
  await page.reload();
  await choose(page, 1);
  await untilAudioHolds(page, 1);
  await comment(page, "On v1");
  await page.locator("audio").evaluate((a: HTMLAudioElement) => a.play());
  const dialog = page.getByRole("dialog");
  const manage = async () => {
    await picker(page).click();
    await page.getByRole("button", { name: "Manage versions…" }).click();
  };
  const v1Plays = async () => {
    await expect(picker(page)).toHaveAccessibleName(/^Mix version: v1\b/);
    await expect(page).toHaveURL(/&v=1$/);
    await expect(page.getByTestId("comments-link")).toContainText("1 comment");
    expect(await audioState(page)).toMatchObject({ paused: false });
    expect(await duration(page)).toBeCloseTo(60, 0);
  };

  await manage();
  await dialog.getByRole("button", { name: "Make v2 current" }).click();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  await v1Plays();

  // Deleting the newest version re-mounts the player.
  await manage();
  await dialog.getByRole("button", { name: "Delete v3" }).click();
  await dialog.getByRole("button", { name: "Delete v3" }).click();
  await expect(dialog.getByText("Deleted v3.", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await v1Plays();

  // The picked version itself deleted: the player and the URL agree on the one that's left.
  await choose(page, 2);
  await expect(page).toHaveURL(/&v=2$/);
  await manage();
  await dialog.getByRole("button", { name: "Delete v2" }).click();
  await dialog.getByRole("button", { name: "Delete v2" }).click();
  await expect(dialog.getByText("Deleted v2.", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page).not.toHaveURL(/v=2/);
  await expect(versionRegion(page)).toContainText("first mix");
});

test("the open version menu covers the waveform's playhead (#168)", async ({ page }) => {
  // A long menu (6 versions here) reaches down over the waveform. v2–v6 are rows only (no audio), so open v1.
  const trackId = await trackWithV1(page, `Menu layer ${Date.now()}`, 20);
  for (let n = 2; n <= 6; n++) await adminAddVersion(DEV, trackId, n);
  await page.goto(trackPage(trackId, `&v=1`));
  await expect(page.getByTestId("waveform")).toHaveAttribute("data-ready", "true");
  await expect.poll(async () => (await audioState(page)).duration, { timeout: 15_000 }).toBeCloseTo(20, 0);
  await seekTo(page, 2); // the playhead sits near the left, under where the menu opens
  await picker(page).click();
  const panel = versionList(page).locator("..");
  const list = (await panel.boundingBox())!;
  const head = (await page.getByTestId("playhead").boundingBox())!;
  // A point on the playhead line that is also inside the open menu.
  const x = head.x + head.width / 2;
  const top = Math.max(list.y, head.y);
  const bottom = Math.min(list.y + list.height, head.y + head.height);
  expect(x).toBeGreaterThan(list.x);
  expect(x).toBeLessThan(list.x + list.width);
  expect(bottom).toBeGreaterThan(top); // they overlap, so the test proves something
  const onTop = await page.evaluate(
    ([px, py]) => {
      // elementFromPoint skips pointer-events: none, which the playhead has; let it be hit for this check.
      (document.querySelector('[data-testid="playhead"]') as HTMLElement).style.pointerEvents = "auto";
      const el = document.elementFromPoint(px, py);
      const menu = document.querySelector('[role="listbox"]')?.parentElement; // the popover, header and padding too
      return !!el && !!menu?.contains(el) && el.getAttribute("data-testid") !== "playhead";
    },
    [x, (top + bottom) / 2],
  );
  expect(onTop).toBe(true);
});

test("the player doesn't move between the current version, an older one and one with no waveform (#311)", async ({ page }) => {
  await trackWithV1(page);
  // Not really an MP3: the browser can't scan it, so v2 has no waveform.
  await uploadNextVersion(page, 2, unscannableMp3());
  await expect(versionRegion(page)).toContainText("rough", { timeout: 30_000 });
  const audioTop = async () => {
    // The transport, under the well (#105: the audio element has no box of its own now).
    const [card, transport] = await Promise.all([versionRegion(page).boundingBox(), page.getByTestId("transport").boundingBox()]);
    return transport!.y - card!.y;
  };
  for (const width of [1100, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await choose(page, 2); // current, no waveform
    // Its bytes aren't audio, so it can't play either: the message sits in the empty well, which keeps its height (#38).
    await expect(page.getByTestId("waveform-missing").getByTestId("playback-problem")).toBeVisible();
    const top = await audioTop();
    await choose(page, 1); // older, so Make current shows
    // A phone drops the version number, which is beside it already; the name is what's shown (#311).
    const label = width < 640 ? "Make current" : "Make v1 current";
    await expect(versionRegion(page).getByRole("button", { name: label, exact: true })).toBeVisible();
    await expect(page.getByTestId("waveform")).toHaveAttribute("data-ready", "true");
    // v1's element has taken the slot (v2's, which can't play, is released).
    await expect.poll(async () => (await audioState(page)).duration, { timeout: 15_000 }).toBeCloseTo(4, 0);
    expect(await audioTop()).toBe(top);
  }
});

test("uploading a new version while an older one is open switches to the new one", async ({ page }) => {
  const trackId = await trackWithV1(page);
  await uploadVersion(page, 2, "second mix.wav", 3);
  await expect(versionRegion(page)).toContainText("second mix", { timeout: 30_000 });
  await choose(page, 1);
  await expect(page).toHaveURL(/[?&]v=1$/);
  await uploadVersion(page, 3, "third mix.wav", 2);
  await expect(versionRegion(page)).toContainText("third mix", { timeout: 30_000 });
  await expect(picker(page)).toHaveAccessibleName(/^Mix version: v3\b/);
  await expect(page).toHaveURL(new RegExp(`/projects/[0-9a-f-]{36}\\?track=${trackId}$`));
});

test("a version whose URL can't be signed says so in its own player, and Try again loads it (#38)", async ({ page }) => {
  await trackWithV1(page); // 4 s
  await uploadVersion(page, 2, "second mix.wav", 6);
  await expect(versionRegion(page)).toContainText("second mix", { timeout: 30_000 });
  // A fresh page view: the page's deck (#432) still holds v1's element from before the upload, which needs no URL.
  await page.reload();
  await expect.poll(async () => (await audioState(page)).duration, { timeout: 15_000 }).toBeCloseTo(6, 0);
  await seekTo(page, 5);
  await page.getByLabel("Comment", { exact: true }).focus(); // a draft at 0:05, past v1's end
  await expect(page.getByTestId("draft-pin")).toHaveAttribute("data-at-ms", /^5\d{3}$/);
  await page.locator("audio").evaluate((a: HTMLAudioElement) => a.play());
  await page.route("**/api/versions/*/playback", (route) => route.fulfill({ status: 500, body: "{}" }));
  await choose(page, 1);
  const problem = versionRegion(page).getByTestId("playback-problem");
  await expect(problem).toContainText("Couldn't load v1.");
  await expect(problem).toContainText("Check your connection, then try again.");
  // The picker stays on the version picked, and nothing plays under the message: play and seek are off.
  await expect(picker(page)).toHaveAccessibleName(/^Mix version: v1\b/);
  await expect(versionRegion(page)).toContainText("first mix");
  await expect(page).toHaveURL(/[?&]v=1$/);
  await expect.poll(async () => (await audioState(page)).paused).toBe(true);
  await expect(page.getByTestId("player-controls")).toHaveAttribute("inert", "");
  // The draft's time came from v2 (still the element underneath): clamped to v1's end, as a switch that works does.
  await expect(page.getByTestId("draft-pin")).toHaveAttribute("data-at-ms", "4000");

  await page.unroute("**/api/versions/*/playback");
  await problem.getByRole("button", { name: "Try again" }).click();
  await expect(problem).toHaveCount(0);
  await expect.poll(async () => (await audioState(page)).duration, { timeout: 15_000 }).toBeCloseTo(4, 0);
  await expect(page.getByTestId("player-controls")).not.toHaveAttribute("inert", /.*/);
});

/** On v1 at 0:03, clicks v2 (its audio held by `hold`) then v3 (whose URL can't be signed): v3 says it couldn't load. */
async function quickSwitchThatFails(page: Page, hold: (route: Route) => Promise<void>) {
  await trackWithV1(page); // 4 s
  await uploadVersion(page, 2, "second mix.wav", 6);
  await expect(versionRegion(page)).toContainText("second mix", { timeout: 30_000 });
  await uploadVersion(page, 3, "third mix.wav", 5);
  await expect(versionRegion(page)).toContainText("third mix", { timeout: 30_000 });
  await choose(page, 1);
  await page.reload(); // ?v=1: a fresh page holds only v1's audio, so v3 needs a URL (#159 keeps the last one heard)
  await expect.poll(async () => (await audioState(page)).duration, { timeout: 15_000 }).toBeCloseTo(4, 0);
  await seekTo(page, 3);
  await page.route(/127\.0\.0\.1:55340\/.*\/v2-/, hold);
  const signedV2 = page.waitForResponse((r) => r.url().includes("/playback") && r.ok());
  await choose(page, 2);
  await signedV2;
  await page.route("**/api/versions/*/playback", (route) => route.fulfill({ status: 500, body: "{}" }));
  await choose(page, 3);
  await expect(versionRegion(page).getByTestId("playback-problem")).toContainText("Couldn't load v3.");
  await expect(picker(page)).toHaveAccessibleName(/^Mix version: v3\b/);
}

test("a quick second switch that fails keeps its message when the first's audio fails too (#38)", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  let aborted = false;
  await quickSwitchThatFails(page, async (route) => {
    await held;
    aborted = true;
    await route.abort("connectionreset");
  });
  release();
  await expect.poll(() => aborted).toBe(true);
  await page.waitForTimeout(500); // proves v2's failure did NOT reach the screen: only time can show it
  // v2 is off screen: its failure doesn't replace what v3's player says.
  await expect(versionRegion(page).getByTestId("playback-problem")).toContainText("Couldn't load v3.");
  await expect(picker(page)).toHaveAccessibleName(/^Mix version: v3\b/);
});

test("after a quick second switch fails, the first still finishes loading and plays from the same spot", async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await quickSwitchThatFails(page, async (route) => {
    await held;
    await route.fallback();
  });

  release(); // v2's audio arrives meanwhile, held for when the listener goes back to it
  await page.unroute("**/api/versions/*/playback");
  await choose(page, 2);
  await expect(versionRegion(page).getByTestId("playback-problem")).toHaveCount(0);
  await expect.poll(async () => (await audioState(page)).duration, { timeout: 15_000 }).toBeCloseTo(6, 0);
  await expect.poll(async () => (await audioState(page)).at).toBeCloseTo(3, 0);
  await page.getByLabel("Comment", { exact: true }).fill("After the race");
  const name = page.getByLabel("Your name");
  if (await name.isVisible()) await name.fill("R.G.");
  await expect(page.getByRole("button", { name: "Post comment" })).toBeEnabled();
});

// --- Seamless switching (#159) ---

/** From now on, only the page's current audio elements count (a player re-mounted by an upload leaves its old one). */
const resetRecorded = (page: Page) =>
  page.evaluate(() => ((window as unknown as { __audios: Set<HTMLAudioElement> }).__audios = new Set(document.querySelectorAll("audio"))));

/** Records every audio element the page plays or creates, so a test can see the ones that aren't on screen. */
async function recordAudioElements(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __audios: Set<HTMLAudioElement> };
    w.__audios = new Set();
    // The server-rendered ones too (parsed from HTML, not created), as they reach the page.
    new MutationObserver(() => document.querySelectorAll("audio").forEach((a) => w.__audios.add(a))).observe(document, {
      childList: true,
      subtree: true,
    });
    // Wraps every overload of createElement, lib.dom's deprecated-tag one included: nothing here calls a deprecated API.
    /* eslint-disable @typescript-eslint/no-deprecated */
    const create = Document.prototype.createElement;
    Document.prototype.createElement = function (this: Document, tag: string, opts?: ElementCreationOptions) {
      const el = create.call(this, tag, opts);
      if (el instanceof HTMLAudioElement) w.__audios.add(el);
      return el;
    } as typeof Document.prototype.createElement;
    /* eslint-enable @typescript-eslint/no-deprecated */
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      if (this instanceof HTMLAudioElement) w.__audios.add(this);
      return play.call(this);
    };
  });
}

type Sample = { at: number; left: number; audible: number };
/** Every 10 ms: the on-screen element's time, the playhead's left (%), and how many elements are making sound. */
async function startSampling(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __audios: Set<HTMLAudioElement>; __samples: Sample[]; __sampler: number };
    w.__samples = [];
    w.__sampler = window.setInterval(() => {
      const a = document.querySelector("audio");
      const playhead = document.querySelector<HTMLElement>('[data-testid="playhead"]');
      if (!a || !playhead) return;
      // Routed through Web Audio (every track since #191), the fade node carries the level; otherwise `volume`.
      const level = (e: HTMLAudioElement & { __mixdownFade?: GainNode }) => e.__mixdownFade?.gain.value ?? e.volume;
      const audible = [...w.__audios].filter((e) => !e.paused && e.readyState >= 3 && level(e) > 0).length;
      w.__samples.push({ at: a.currentTime, left: parseFloat(playhead.style.left), audible });
    }, 10);
  });
}
async function stopSampling(page: Page): Promise<Sample[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __samples: Sample[]; __sampler: number };
    clearInterval(w.__sampler);
    return w.__samples;
  });
}
/** The elements holding audio: a released one has no src. */
const heldElements = (page: Page) =>
  page.evaluate(() => [...(window as unknown as { __audios: Set<HTMLAudioElement> }).__audios].filter((a) => a.getAttribute("src")).length);
const audibleNow = (page: Page) =>
  page.evaluate(() =>
    [...(window as unknown as { __audios: Set<HTMLAudioElement & { __mixdownFade?: GainNode }> }).__audios].filter(
      (a) => !a.paused && (a.__mixdownFade?.gain.value ?? a.volume) > 0,
    ).length,
  );

test("switching while playing has no gap and the playhead stays put; a version heard before is reused (#159)", async ({ page }) => {
  await recordAudioElements(page);
  await trackWithV1(page, `Seamless ${Date.now()}`, 40);
  await uploadVersion(page, 2, "second mix.wav", 45);
  await expect(versionRegion(page)).toContainText("second mix", { timeout: 30_000 });
  // A fresh page view: the page's deck (#432) still holds v1's element from before the upload.
  await page.reload();
  await expect.poll(async () => (await audioState(page)).duration, { timeout: 15_000 }).toBeCloseTo(45, 0);
  await expect(page.getByTestId("waveform")).toHaveAttribute("data-ready", "true");
  // Silent test files: no loudness matching, but since #191 the graph is built anyway (the live meter), so fades are on
  // the fade node, which the samples below read.
  await expect(page.getByTestId("match-loudness")).toHaveCount(0);
  await resetRecorded(page);
  await page.evaluate(() => ((window as unknown as { marker: number }).marker = 1)); // gone if the page reloads
  await seekTo(page, 20);
  await page.locator("audio").evaluate((a: HTMLAudioElement) => a.play());
  await expect.poll(async () => (await audioState(page)).at).toBeGreaterThan(20.3);
  const v2El = await page.locator("audio").elementHandle();

  let signs = 0;
  page.on("request", (r) => /\/api\/versions\/[0-9a-f-]{36}\/playback(\?|$)/.test(r.url()) && signs++);
  // Switch to v1, a version the page hasn't loaded: v2 plays on until v1 is ready at the same time.
  await startSampling(page);
  await choose(page, 1);
  await expect.poll(async () => (await audioState(page)).duration, { timeout: 15_000 }).toBeCloseTo(40, 0);
  await page.waitForTimeout(300); // samples a stretch after the switch: the stretch is the point
  let samples = await stopSampling(page);
  expect(signs).toBe(1);
  expect(samples.length).toBeGreaterThan(10);
  expect(samples.every((s) => s.audible >= 1)).toBe(true); // never silent
  expect(samples.filter((s) => s.audible > 1).length).toBeLessThanOrEqual(5); // two at once only for the crossfade
  expect(Math.min(...samples.map((s) => s.at))).toBeGreaterThan(20); // never back at 0:00
  expect(Math.min(...samples.map((s) => s.left))).toBeGreaterThan(40); // the playhead neither (0:20 of 45 s is 44 %)
  expect((await audioState(page)).paused).toBe(false);
  expect(await audibleNow(page)).toBe(1); // v2 is stopped, not just quiet
  const v1El = await page.locator("audio").elementHandle();
  expect(await page.evaluate(([a, b]) => a !== b, [v1El, v2El])).toBe(true);

  // Back to v2: its element (and its buffered audio) is reused, no new URL. Then v1 again, the same way.
  for (const [n, el] of [
    [2, v2El],
    [1, v1El],
  ] as const) {
    const before = (await audioState(page)).at;
    await startSampling(page);
    await choose(page, n);
    await expect.poll(() => page.evaluate((e) => document.querySelector("audio") === e, el)).toBe(true);
    await page.waitForTimeout(300); // samples a stretch after the switch: the stretch is the point
    samples = await stopSampling(page);
    expect(samples.every((s) => s.audible >= 1)).toBe(true);
    expect(Math.min(...samples.map((s) => s.at))).toBeGreaterThan(before - 0.2);
    expect(await audibleNow(page)).toBe(1);
  }
  expect(signs).toBe(1);
  expect(await heldElements(page)).toBe(2);

  // A switch the moment a re-sign starts fading in: v1's audio fails (as an expired URL would), a fresh v1 element
  // loads and fades in, and v2 is picked while it does. Checks the end state: one player on screen, one version
  // audible, the old v1 released. The pick lands inside the re-sign's fade, so the switch has to wait for the deck's
  // lock (a swap holds it through its fade) instead of committing on top of it.
  // The re-sign's end-of-fade timer is held until the pick has had its chance to commit, so the pick always lands
  // inside the lock however slow the runner is (#777: a wall-clock guard on the test's own clicks failed at 39 ms).
  const pick = await page.evaluate(
    async ([v1, v2, lockMs]) => {
      const w = window as unknown as { __audios: Set<HTMLAudioElement & { __mixdownFade?: GainNode }> };
      const realSetTimeout = window.setTimeout;
      let release: (() => void) | null = null;
      // Only the first timer of the lock's length: the re-sign's swap. The pick's own swap, if it ever got in, runs as usual.
      window.setTimeout = ((fn: () => void, ms?: number) => {
        if (ms !== lockMs || release) return realSetTimeout(fn, ms);
        window.setTimeout = realSetTimeout;
        release = fn;
        return 0;
      }) as typeof window.setTimeout;
      v1.dispatchEvent(new Event("error"));
      // Fading in (its level above 0): the deck has just made the fresh element the audible one.
      const until = performance.now() + 10_000;
      const level = (a: HTMLAudioElement & { __mixdownFade?: GainNode }) => a.__mixdownFade?.gain.value ?? a.volume;
      while (![...w.__audios].some((a) => a !== v1 && a !== v2 && !a.isConnected && !a.paused && level(a) > 0) && performance.now() < until)
        await new Promise((r) => realSetTimeout(r, 1));
      window.setTimeout = realSetTimeout;
      const held = release !== null;
      document.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]')!.click();
      await new Promise((r) => realSetTimeout(r, 0));
      const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
      options.find((o) => /^v2\b/.test(o.getAttribute("aria-label") ?? ""))!.click();
      // Time for a switch that didn't wait for the lock to start v2; one that waits leaves it paused.
      await new Promise((r) => realSetTimeout(r, 300));
      const v2Started = !(v2 as HTMLAudioElement).paused;
      (release as (() => void) | null)?.();
      return { held, v2Started };
    },
    [v1El, v2El, SWAP_LOCK_MS] as const,
  );
  expect(pick.held).toBe(true); // the re-sign's fade was still holding the lock when v2 was picked
  expect(pick.v2Started).toBe(false); // the switch waited for it
  await expect.poll(() => page.evaluate((e) => document.querySelector("audio") === e, v2El)).toBe(true);
  await page.waitForTimeout(300); // lets the crossfade end; then proves the old v1 did NOT stay held
  await expect(page.locator("audio")).toHaveCount(1);
  expect(await audibleNow(page)).toBe(1);
  expect((await audioState(page)).paused).toBe(false);
  expect(await heldElements(page)).toBe(2); // v2 and the fresh v1; the old v1 was released
  expect(signs).toBe(2); // the re-sign

  // Paused stays paused, at the same time.
  await page.locator("audio").evaluate((a: HTMLAudioElement) => a.pause());
  const pausedAt = (await audioState(page)).at;
  await startSampling(page);
  await choose(page, 1); // the fresh v1 element from the re-sign
  await expect.poll(async () => (await audioState(page)).duration, { timeout: 15_000 }).toBeCloseTo(40, 0);
  samples = await stopSampling(page);
  expect(Math.min(...samples.map((s) => s.at))).toBeGreaterThan(pausedAt - 0.2);
  expect((await audioState(page)).paused).toBe(true);
  expect((await audioState(page)).at).toBeCloseTo(pausedAt, 1);
  expect(await audibleNow(page)).toBe(0);

  // Playing at 0:43 of v2, switch to the 40 s v1: it waits at its end, not back at 0:00.
  await choose(page, 2);
  await expect.poll(() => page.evaluate((e) => document.querySelector("audio") === e, v2El)).toBe(true);
  await seekTo(page, 43);
  await page.locator("audio").evaluate((a: HTMLAudioElement) => a.play());
  await expect.poll(async () => (await audioState(page)).at).toBeGreaterThan(43.2);
  await startSampling(page);
  await choose(page, 1);
  await expect.poll(async () => (await audioState(page)).duration, { timeout: 15_000 }).toBeCloseTo(40, 0);
  await page.waitForTimeout(300); // samples a stretch after the switch: the stretch is the point
  samples = await stopSampling(page);
  expect(Math.min(...samples.map((s) => s.at))).toBeGreaterThan(39.9);
  expect((await audioState(page)).at).toBeCloseTo(40, 0);
  expect(await audibleNow(page)).toBe(0);
  expect(await page.evaluate(() => (window as unknown as { marker?: number }).marker)).toBe(1);
});

test("only the version playing and the last one heard keep their audio (#159)", async ({ page }) => {
  await recordAudioElements(page);
  await trackWithV1(page); // 4 s
  await uploadVersion(page, 2, "second mix.wav", 6);
  await expect(versionRegion(page)).toContainText("second mix", { timeout: 30_000 });
  await uploadVersion(page, 3, "third mix.wav", 5);
  await expect(versionRegion(page)).toContainText("third mix", { timeout: 30_000 });
  await expect.poll(async () => (await audioState(page)).duration, { timeout: 15_000 }).toBeCloseTo(5, 0);
  await resetRecorded(page);
  await seekTo(page, 2);
  for (const [n, seconds] of [
    [1, 4],
    [2, 6],
    [1, 4],
    [3, 5],
  ] as const) {
    await choose(page, n);
    await expect.poll(async () => (await audioState(page)).duration, { timeout: 15_000 }).toBeCloseTo(seconds, 0);
    await expect.poll(async () => (await audioState(page)).at).toBeCloseTo(2, 0);
    await expect.poll(() => heldElements(page)).toBeLessThanOrEqual(2);
  }
  await page.locator("audio").evaluate((a: HTMLAudioElement) => a.play());
  await choose(page, 2); // v2 was released when v3 came on: loaded again, still from the same time
  await expect.poll(async () => (await audioState(page)).duration, { timeout: 15_000 }).toBeCloseTo(6, 0);
  await expect.poll(() => audibleNow(page)).toBe(1);
  expect((await audioState(page)).at).toBeGreaterThan(2);
  expect(await heldElements(page)).toBe(2);
});

// ---------- The current version (#90) ----------
/** Opens the picker, checks that only version `current` of `count` carries the Current tag, and closes it. */
async function expectCurrent(page: Page, current: number, count = 2) {
  await picker(page).click();
  for (let n = 1; n <= count; n++) {
    const option = versionList(page).getByRole("option", { name: new RegExp(`^v${n}\\b`) });
    if (n === current) await expect(option).toContainText("Current");
    else await expect(option).not.toContainText("Current");
  }
  await page.keyboard.press("Escape");
  await expect(versionList(page)).toHaveCount(0);
}

test("uploading v2 makes it current; making v1 current makes the project page and share link open v1", async ({
  page,
  browser,
}) => {
  const title = `Current ${Date.now()}`;
  const trackId = await trackWithV1(page, title);
  await uploadVersion(page, 2, "second mix.wav", 7);
  await expect(versionRegion(page)).toContainText("second mix", { timeout: 30_000 });
  await expectCurrent(page, 2);
  await expect(picker(page)).toHaveAccessibleName(/^Mix version: v2 second mix Current/); // name and tag are read out (#131)
  await expect(versionRegion(page).getByRole("button", { name: /^Make v\d current$/ })).toHaveCount(0);
  const v2Id = (await versionRegion(page).getAttribute("data-version-id"))!;

  // The engineer makes v1 current from the track page.
  await choose(page, 1);
  await expect(versionRegion(page)).toContainText("first mix");
  const actions = recordActions(page);
  await versionRegion(page).getByRole("button", { name: "Make v1 current" }).click();
  await expectCurrent(page, 1);
  const makeCurrent = actions.at(-1)!; // the makeCurrent Server Action, to replay as others below
  await expect(versionRegion(page).getByRole("button", { name: "Make v1 current" })).toHaveCount(0);

  // A fresh load with no ?v opens v1. The track sheet's VERSION column: project-page.spec.
  await page.goto(trackPage(trackId));
  await expect(picker(page)).toHaveAccessibleName(/^Mix version: v1\b/);
  await expect(versionRegion(page)).toContainText("first mix");

  // The client's link opens v1, tagged Current, with no way to change it.
  await page.goto(trackPage(trackId));
  const { sharePath } = await createProjectLink(page);
  const ctx = await browser.newContext();
  const client = await ctx.newPage();
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);
  await expect(versionRegion(client)).toContainText("first mix");
  await expectCurrent(client, 1);
  await choose(client, 2);
  await expect(versionRegion(client)).toContainText("second mix");
  await expect(client.getByRole("button", { name: /^Make v\d current$/ })).toHaveCount(0);

  // The server enforces it: the client's own call to make v2 current changes nothing, nor does one without a session
  // or from another site (Next refuses an action whose Origin isn't the page's host).
  const args = [{ trackId, versionId: v2Id }];
  const onClientPage = postedTo(makeCurrent, client.url());
  expect(await replayAction(client.request, onClientPage, args)).toEqual({ ok: false, error: "You can't change this track's current version." });
  const stranger = await browser.newContext();
  expect(await replayAction(stranger.request, onClientPage, args)).toEqual({ ok: false, error: "Your session ended. Sign in again." });
  await stranger.close();
  await expectOriginRefused(page.request, makeCurrent, args);
  expect(await replayAction(page.request, makeCurrent, [{ trackId, versionId: "nope" }])).toEqual({ ok: false, error: "Invalid request." });
  await client.goto(new URL(client.url()).pathname); // no ?v
  await expect(versionRegion(client)).toContainText("first mix");
  await ctx.close();
});
