import { expect, test } from "@playwright/test";
import { closeSync, openSync, ftruncateSync, mkdirSync, writeSync } from "node:fs";
import path from "node:path";
import { signIn } from "./mailpit";
import { DEV } from "./users";
import { openAddTrack, TRACK_URL } from "./projects";
import { wavHeader } from "./share";


/** A valid PCM WAV: 44-byte header + `seconds` of silence (16-bit, 44.1 kHz, stereo). */
function wav(seconds: number): Buffer {
  const data = 44100 * 2 * 2 * seconds;
  const b = Buffer.alloc(44 + data);
  b.write("RIFF", 0); b.writeUInt32LE(36 + data, 4); b.write("WAVE", 8);
  b.write("fmt ", 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(44100, 24); b.writeUInt32LE(44100 * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(data, 40);
  return b;
}

async function startNewTrack(page: import("@playwright/test").Page, title: string) {
  await openAddTrack(page);
  await page.getByLabel("Title").fill(title);
}

test("upload a WAV, then the project page plays its mix", async ({ page }) => {
  const title = `Upload ${Date.now()}`;
  await signIn(page, DEV);
  await startNewTrack(page, title);
  await page.getByLabel("Mix").setInputFiles({ name: "final mix.wav", mimeType: "audio/wav", buffer: wav(10) });
  await page.getByRole("button", { name: "Add track and upload" }).click();

  await expect(page).toHaveURL(TRACK_URL, { timeout: 30_000 });
  // Its project page, with the track selected in the player (#246).
  const version = page.getByRole("region", { name: "Mix" });
  await expect(version).toContainText("final mix.wav");
  await expect(version).toContainText("1.7 MB");
  await expect(page.getByText("No mix uploaded yet")).toHaveCount(0);

  // What's playing (#227): the tag, and its tooltip after a hover; Esc closes it.
  const tag = version.getByTestId("playback-tag");
  await expect(tag).toHaveText("Lossless");
  const tip = version.getByRole("tooltip");
  await expect(tip).toBeHidden();
  await tag.hover();
  await expect(tip).toBeVisible();
  await expect(tip).toHaveText(/^LosslessYou're hearing the original WAV, exactly as the studio uploaded it\./);
  await expect(tag).toHaveAccessibleDescription(/original WAV/);
  await page.keyboard.press("Escape");
  await expect(tip).toBeHidden();
});

test("the progress bar advances during a slow upload", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  mkdirSync(testInfo.outputDir, { recursive: true });
  const big = path.join(testInfo.outputDir, "slow.wav");
  const fd = openSync(big, "w");
  const dataBytes = 100 * 1024 * 1024 - 44;
  writeSync(fd, wavHeader(dataBytes, 2, 48000, 24)); // a real header, so the content check (#24) passes
  ftruncateSync(fd, 100 * 1024 * 1024); // sparse: 100 MB of silence
  closeSync(fd);

  await signIn(page, DEV);
  await startNewTrack(page, `Progress ${Date.now()}`);
  await page.getByLabel("Mix").setInputFiles(big);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: 20 * 1024 * 1024,
  });
  await page.getByRole("button", { name: "Add track and upload" }).click();

  const bar = page.getByLabel("Upload progress");
  await expect(bar).toBeVisible({ timeout: 30_000 });
  const value = () => bar.getAttribute("value").then(Number);
  await expect.poll(value).toBeGreaterThan(0);
  const first = await value();
  await expect.poll(value).toBeGreaterThan(first); // it moves, not just appears
  await expect(page).toHaveURL(TRACK_URL, { timeout: 90_000 });
});

test("an MP3 uploads too", async ({ page }) => {
  const title = `MP3 ${Date.now()}`;
  await signIn(page, DEV);
  await startNewTrack(page, title);
  await page.getByLabel("Mix").setInputFiles(path.join(__dirname, "fixtures", "tone-5s.mp3"));
  await page.getByRole("button", { name: "Add track and upload" }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 30_000 });
  await expect(page.getByRole("region", { name: "Mix" })).toContainText("tone-5s.mp3");
  await expect(page.getByTestId("playback-tag")).toHaveText("MP3"); // #227
});

test("a mix is required, and the picked file is confirmed", async ({ page }) => {
  await signIn(page, DEV);
  await startNewTrack(page, `Needs file ${Date.now()}`);
  await page.getByRole("button", { name: "Add track and upload" }).click();
  await expect(page).toHaveURL(/\/tracks\/new$/); // browser blocks submit: file input is required
  expect(await page.getByLabel("Mix").evaluate((el: HTMLInputElement) => el.validity.valueMissing)).toBe(true);

  await page.getByLabel("Mix").setInputFiles({ name: "take 3.wav", mimeType: "audio/wav", buffer: wav(1) });
  await expect(page.getByText("Ready to upload: take 3.wav (172 KB)")).toBeVisible();
});

test("files over 500 MB are rejected before uploading", async ({ page }, testInfo) => {
  // Sparse file: reports 600 MB without using the disk space.
  mkdirSync(testInfo.outputDir, { recursive: true });
  const big = path.join(testInfo.outputDir, "huge.wav");
  const fd = openSync(big, "w");
  ftruncateSync(fd, 600 * 1024 * 1024);
  closeSync(fd);

  await signIn(page, DEV);
  await startNewTrack(page, `Too big ${Date.now()}`);
  await page.getByLabel("Mix").setInputFiles(big);
  await expect(page.getByText("That file is 600 MB. The limit is 500 MB.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add track and upload" })).toBeDisabled();
});

test("non-audio files are rejected before uploading", async ({ page }) => {
  await signIn(page, DEV);
  await startNewTrack(page, `Wrong type ${Date.now()}`);
  for (const name of ["notes.txt", "mix.aifc", "mix.ogg"]) {
    await page.getByLabel("Mix").setInputFiles({ name, mimeType: "application/octet-stream", buffer: Buffer.from("x") });
    await expect(page.getByText("Only WAV, AIFF, FLAC, MP3, AAC or M4A files can be uploaded.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Add track and upload" })).toBeDisabled();
  }
});
