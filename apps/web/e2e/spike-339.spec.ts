// SPIKE #339, not for merge: the #72 test against prototype B (comments posted by a Server Action + refresh()).
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { createProjectLink, revokeProjectLink } from "./share";
import { DEV, DEV2 } from "./users";
import { openAddTrack, TRACK_URL, songIdOf } from "./projects";

// Timestamped comments (issue #46): a client comments at a moment, the engineer sees it there.

/** Mono 8 kHz 16-bit WAV, a quiet square wave (so the waveform has bars). Small even at 100 s. */
function wav(seconds: number): Buffer {
  const rate = 8000, frames = rate * seconds, data = frames * 2;
  const b = Buffer.alloc(44 + data);
  b.write("RIFF", 0); b.writeUInt32LE(36 + data, 4); b.write("WAVE", 8);
  b.write("fmt ", 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(data, 40);
  for (let f = 0; f < frames; f++) b.writeInt16LE(f % 80 < 40 ? 4000 : -4000, 44 + f * 2);
  return b;
}

/** Engineer uploads a 100 s mix and creates a share link. 100 s makes waveform x% = x seconds. */
async function engineerShares(page: Page, title: string) {
  await signIn(page, DEV);
  await openAddTrack(page);
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Mix").setInputFiles({ name: "comment mix.wav", mimeType: "audio/wav", buffer: wav(100) });
  await page.getByRole("button", { name: "Add track and upload" }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 60_000 });
  const songUrl = page.url();
  return { songUrl, ...(await createProjectLink(page)) };
}

const audioTime = (page: Page) => page.locator("audio").evaluate((a: HTMLAudioElement) => a.currentTime);
const audioPaused = (page: Page) => page.locator("audio").evaluate((a: HTMLAudioElement) => a.paused);

/** A seek, as the native controls would make one. */
async function seekTo(page: Page, seconds: number) {
  await page.locator("audio").evaluate((a: HTMLAudioElement, s) => (a.currentTime = s), seconds);
}

/** Clicks the waveform at `fraction` of its width (on a 100 s mix, fraction × 100 seconds). */
async function clickWaveform(wave: Locator, fraction: number) {
  const box = (await wave.boundingBox())!;
  await wave.click({ position: { x: box.width * fraction, y: box.height / 2 } });
}

test("SPIKE #339 B: a Server Action that refreshes the page keeps the same <audio> playing", async ({ page, browser }) => {
  const { sharePath } = await engineerShares(page, `Playback ${Date.now()}`);

  const ctx = await browser.newContext();
  const client = await ctx.newPage();
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/review\//);
  await expect(client.getByTestId("waveform")).toHaveAttribute("data-ready", "true");
  await expect.poll(() => client.locator("audio").evaluate((a: HTMLAudioElement) => a.duration)).toBeCloseTo(100, 0);

  // Tag the page and the audio element: a reload or a re-mounted player would lose the tags.
  await client.evaluate(() => ((window as unknown as { __probe: boolean }).__probe = true));
  const audio = client.locator("audio");
  const src = await audio.evaluate((a: HTMLAudioElement) => {
    a.dataset.probe = "same";
    return a.currentSrc;
  });
  await audio.evaluate((a: HTMLAudioElement) => a.play());
  await expect.poll(() => audioTime(client)).toBeGreaterThan(0.5);

  // The first comment also saves the client's name (which writes the session cookie).
  await client.getByLabel("Comment", { exact: true }).focus();
  await client.getByLabel("Your name").fill("C.S.");
  await client.getByLabel("Comment", { exact: true }).fill("Love the intro");
  const before = await audioTime(client);
  // Any re-render of the page (a Server Action's refresh, router.refresh) is an RSC request.
  const rsc: string[] = [];
  client.on("request", (r) => {
    const h = r.headers();
    if (h["rsc"] || h["next-action"] || r.url().includes("_rsc=")) rsc.push(r.url());
  });
  const posted = client.waitForResponse((r) => !!r.request().headers()["next-action"]);
  const t0 = Date.now();
  await client.getByRole("button", { name: "Post comment" }).click();
  const res = await posted;
  expect(res.status()).toBe(200);
  const bytes = (await res.body()).length;
  await expect(client.getByRole("region", { name: "Comments" })).toContainText("Love the intro");
  console.log(`SPIKE339 action+refresh: ${Date.now() - t0} ms to the comment on screen, response ${bytes} bytes`);

  const list = client.getByRole("region", { name: "Comments" });
  await expect(list).toContainText("Love the intro");
  await expect(client.getByTestId("comment-pin")).toHaveCount(1);
  await expect(client.getByText("Posting as C.S.")).toHaveCount(0); // composer reset

  // Give any refresh time to land, then check nothing was reloaded and the audio never stopped.
  await client.waitForTimeout(1500);
  expect(await client.evaluate(() => (window as unknown as { __probe?: boolean }).__probe)).toBe(true);
  expect(await audio.evaluate((a: HTMLAudioElement) => a.dataset.probe)).toBe("same");
  expect(await audio.evaluate((a: HTMLAudioElement) => a.currentSrc)).toBe(src);
  expect(await audioPaused(client)).toBe(false);
  expect(await audioTime(client)).toBeGreaterThan(before + 1);
  expect(rsc.length).toBeGreaterThan(0); // the page DID re-render on the server

  // A second post (the name is saved now) keeps playing too.
  await client.getByLabel("Comment", { exact: true }).focus();
  await client.getByLabel("Comment", { exact: true }).fill("Chorus lift is great");
  await client.getByRole("button", { name: "Post comment" }).click();
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await client.waitForTimeout(1000);
  expect(await audio.evaluate((a: HTMLAudioElement) => a.currentSrc)).toBe(src);
  expect(await audioPaused(client)).toBe(false);
  expect(rsc.length).toBeGreaterThan(0); // the page DID re-render on the server
  await ctx.close();
});

