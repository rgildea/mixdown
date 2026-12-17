import { expect, test } from "@playwright/test";
import { closeSync, openSync, ftruncateSync, mkdirSync, writeSync } from "node:fs";
import path from "node:path";
import { signIn } from "./mailpit";
import { DEV } from "./users";
import { addTrack, openAddTrack, openAddTracks } from "./projects";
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


test("upload a WAV, then the project page plays its mix", async ({ page }) => {
  const title = `Upload ${Date.now()}`;
  await signIn(page, DEV);
  await openAddTrack(page);
  await addTrack(page, title, { name: "final mix.wav", mimeType: "audio/wav", buffer: wav(10) });
  // Its project page, with the track selected in the player (#246).
  const version = page.getByRole("region", { name: "Mix" });
  await expect(version).toContainText("final mix");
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
  await openAddTrack(page);
  const dialog = await openAddTracks(page, big);
  await dialog.getByLabel(/^Title of track /).fill(`Progress ${Date.now()}`);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: 20 * 1024 * 1024,
  });
  await dialog.getByRole("button", { name: "Add 1 track" }).click();

  // The new track's player slot shows its upload (#534).
  const bar = page.getByRole("region", { name: "Mix" }).getByLabel("Upload progress");
  await expect(bar).toBeVisible({ timeout: 30_000 });
  const value = () => bar.getAttribute("value").then(Number);
  await expect.poll(value).toBeGreaterThan(0);
  const first = await value();
  await expect.poll(value).toBeGreaterThan(first); // it moves, not just appears
  // Done: the rest of the 100 MB only passes time (#447). Other tests prove an upload finishes.
});

test("an MP3 uploads too", async ({ page }) => {
  const title = `MP3 ${Date.now()}`;
  await signIn(page, DEV);
  await openAddTrack(page);
  await addTrack(page, title, path.join(__dirname, "fixtures", "tone-5s.mp3"));
  await expect(page.getByRole("region", { name: "Mix" })).toContainText("tone-5s");
  await expect(page.getByTestId("playback-tag")).toHaveText("MP3"); // #227
});

test("Add tracks lists the picked file, and adds nothing without one (#534)", async ({ page }) => {
  await signIn(page, DEV);
  await openAddTrack(page);
  const dialog = await openAddTracks(page, { name: "take 3.wav", mimeType: "audio/wav", buffer: wav(1) });
  const row = dialog.getByRole("listitem", { name: "take 3.wav" });
  await expect(row).toContainText("172 KB");
  await expect(dialog.getByLabel("Title of track 01")).toHaveValue("take 3");
  await row.getByRole("button", { name: "Remove take 3.wav" }).click();
  await expect(dialog.getByRole("button", { name: "Choose files" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Add tracks" })).toBeDisabled();
});
