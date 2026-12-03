// GATE #393 (not for merge): comments posted by a Server Action that calls refresh() (ADR 0022) re-render the whole
// page on the server. These check that the playing <audio> survives it: same element, same source, never paused, and
// (with loudness match on) the same Web Audio graph. Run in WebKit: playwright.gate-393.config.ts.
import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { createProjectLink } from "./share";
import { DEV } from "./users";
import { openAddTrack, TRACK_URL, uploadNextVersion } from "./projects";
import { matchSwitch, nodeGainDb, outputRms, sineWav, versionPanel } from "./loudness-helpers";
import type { MatchedAudio } from "../src/components/use-loudness-match";

/** Mono 8 kHz 16-bit WAV, a quiet square wave (so the waveform has bars). */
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

const audio = (page: Page) => page.locator("audio");
const audioTime = (page: Page) => audio(page).evaluate((a: HTMLAudioElement) => a.currentTime);
const audioPaused = (page: Page) => audio(page).evaluate((a: HTMLAudioElement) => a.paused);

/** Tags the window and the <audio>, and counts paused/emptied events: a reload or a re-mounted player loses the tags. */
async function probe(page: Page) {
  await page.evaluate(() => ((window as unknown as { __probe: boolean }).__probe = true));
  return audio(page).evaluate((a: HTMLAudioElement) => {
    a.dataset.probe = "same";
    const w = window as unknown as { __events: string[] };
    w.__events = [];
    for (const e of ["pause", "emptied", "abort", "loadstart", "waiting"]) a.addEventListener(e, () => w.__events.push(e));
    return a.currentSrc;
  });
}

/** Watches for RSC requests: the proof that the page DID re-render on the server. */
function rscRequests(page: Page) {
  const seen: string[] = [];
  page.on("request", (r) => {
    const h = r.headers();
    if (h["rsc"] || h["next-action"] || r.url().includes("_rsc=")) seen.push(r.url());
  });
  return seen;
}

async function post(page: Page, text: string, name?: string) {
  const box = page.getByLabel("Comment", { exact: true });
  await box.focus();
  // The name field shows until the user's first comment saves it (an engineer's profile outlives the test).
  const nameField = page.getByLabel("Your name");
  if (name && (await nameField.isVisible())) await nameField.fill(name);
  await box.fill(text);
  const posted = page.waitForResponse((r) => !!r.request().headers()["next-action"]);
  await page.getByRole("button", { name: "Post comment" }).click();
  expect((await posted).status()).toBe(200);
  await expect(page.getByRole("region", { name: "Comments" })).toContainText(text);
}

async function stillPlaying(page: Page, src: string, before: number) {
  await page.waitForTimeout(1500); // let any refresh land
  expect(await page.evaluate(() => (window as unknown as { __probe?: boolean }).__probe)).toBe(true);
  expect(await audio(page).evaluate((a: HTMLAudioElement) => a.dataset.probe)).toBe("same");
  expect(await audio(page).evaluate((a: HTMLAudioElement) => a.currentSrc)).toBe(src);
  expect(await audioPaused(page)).toBe(false);
  expect(await audioTime(page)).toBeGreaterThan(before + 1);
  expect(await page.evaluate(() => (window as unknown as { __events: string[] }).__events)).toEqual([]);
}

test("a client's comment (Server Action + refresh) keeps the same <audio> playing", async ({ page, browser }) => {
  await signIn(page, DEV);
  await openAddTrack(page);
  await page.getByLabel("Title").fill(`Gate ${Date.now()}`);
  await page.getByLabel("Mix").setInputFiles({ name: "gate mix.wav", mimeType: "audio/wav", buffer: wav(100) });
  await page.getByRole("button", { name: "Add track and upload" }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 60_000 });
  const { sharePath } = await createProjectLink(page);

  const ctx = await browser.newContext();
  const client = await ctx.newPage();
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/review\//);
  await expect(client.getByTestId("waveform")).toHaveAttribute("data-ready", "true");
  await expect.poll(() => audio(client).evaluate((a: HTMLAudioElement) => a.duration)).toBeCloseTo(100, 0);

  const src = await probe(client);
  await audio(client).evaluate((a: HTMLAudioElement) => a.play());
  await expect.poll(() => audioTime(client)).toBeGreaterThan(0.5);
  const rsc = rscRequests(client);

  // The first comment also saves the client's name (which writes the session cookie).
  let before = await audioTime(client);
  await post(client, "Love the intro", "C.S.");
  await stillPlaying(client, src, before);
  expect(rsc.length).toBeGreaterThan(0);

  before = await audioTime(client);
  await post(client, "Chorus lift is great");
  await expect(client.getByRole("region", { name: "Comments" }).getByRole("listitem")).toHaveCount(2);
  await stillPlaying(client, src, before);
  await ctx.close();
});

test("with loudness match on, a comment keeps the same Web Audio graph playing", async ({ page }) => {
  test.setTimeout(120_000);
  // Set up at desktop width, where the upload's status shows in the player; listen at the profile's own size.
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, DEV);
  await openAddTrack(page);
  await page.getByLabel("Title").fill(`Gate match ${Date.now()}`);
  await page.getByLabel("Mix").setInputFiles({ name: "quiet.wav", mimeType: "audio/wav", buffer: sineWav(30, -20) });
  await page.getByRole("button", { name: "Add track and upload" }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 60_000 });
  await uploadNextVersion(page, 2, { name: "loud.wav", mimeType: "audio/wav", buffer: sineWav(30, -10) });
  await expect(versionPanel(page).getByRole("button", { name: /^Upload v3 of / })).toBeVisible({ timeout: 60_000 });
  await page.setViewportSize(size);
  await page.reload(); // a fresh page view, as a listener would open it
  await expect(page.getByTestId("waveform")).toHaveAttribute("data-ready", "true");
  await expect(matchSwitch(page)).toBeChecked();

  const src = await probe(page);
  await audio(page).evaluate((a: HTMLAudioElement) => a.play());
  await expect.poll(() => nodeGainDb(page), { timeout: 15_000 }).not.toBeNull();
  await expect.poll(() => audioTime(page)).toBeGreaterThan(0.5);
  const gain = await nodeGainDb(page);
  const ctxState = () => audio(page).evaluate((a: MatchedAudio) => a.__mixdownGain?.context.state);
  expect(await ctxState()).toBe("running");
  const rsc = rscRequests(page);

  const before = await audioTime(page);
  await post(page, "Snare is hot at the drop", "R.G.");
  await stillPlaying(page, src, before);
  expect(rsc.length).toBeGreaterThan(0);
  expect(await nodeGainDb(page)).toBeCloseTo(gain!, 1);
  expect(await ctxState()).toBe("running");
  expect(await outputRms(page)).toBeGreaterThan(0.01); // sound still comes out of the graph
});
