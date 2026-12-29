import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import { audio, dragFiles } from "./drag";
import { signIn } from "./mailpit";
import { openAddTracks, openNewProject, pickNextVersion, TRACK_URL } from "./projects";
import { adminAddTrack, adminAddVersion, adminCreateTrack, adminSql } from "./tamper";
import { DEV } from "./users";
import { rf64, riffChunk, wav } from "../unit/tag-builders";

// A dropped or picked file shows its format, sample rate, bit depth and channels before anything uploads (#566): on New
// project, Add tracks, a new version and a round. The wording's edge cases are in unit/file-info-rules.spec.ts, the
// header reader's in unit/file-info.spec.ts.

/** One second of silence as a WAV with this format. */
function silence(rate: number, bits: number, channels: number) {
  const frame = (channels * bits) / 8;
  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(1, 0);
  fmt.writeUInt16LE(channels, 2);
  fmt.writeUInt32LE(rate, 4);
  fmt.writeUInt32LE(rate * frame, 8);
  fmt.writeUInt16LE(frame, 12);
  fmt.writeUInt16LE(bits, 14);
  return wav(riffChunk("fmt ", fmt), riffChunk("data", Buffer.alloc(rate * frame)));
}
const file = (name: string, buffer: Buffer) => ({ name, mimeType: "audio/wav", buffer });
const fixture = (name: string) => path.join(__dirname, "fixtures", name);
const row = (page: Page, name: string) => page.getByRole("listitem", { name, exact: true });

test("New project: one file and a dropped group show each file's details; a file it can't read shows its size and still uploads", async ({ page }) => {
  await signIn(page, DEV);
  let dialog = await openNewProject(page);
  await dialog.getByTestId("add-files-input").setInputFiles(file("One.wav", silence(48000, 24, 2)));
  await expect(dialog.getByText("281 KB · WAV · 48 kHz · 24-bit · Stereo", { exact: true })).toBeVisible();

  // The wrong bounces show beside the right one.
  const dataTransfer = await dragFiles(page, dialog, [audio("Mono.wav", silence(48000, 24, 1)), audio("Cd.wav", silence(44100, 16, 2))]);
  await dialog.dispatchEvent("drop", { dataTransfer });
  await expect(row(page, "One.wav")).toContainText("WAV · 48 kHz · 24-bit · Stereo");
  await expect(row(page, "Mono.wav")).toContainText("WAV · 48 kHz · 24-bit · Mono");
  await expect(row(page, "Cd.wav")).toContainText("WAV · 44.1 kHz · 16-bit · Stereo");

  // An RF64 WAV's header isn't read.
  dialog = await openNewProject(page);
  await dialog.getByTestId("add-files-input").setInputFiles(file("Long.wav", rf64("RF64", 44100 * 4)));
  await expect(dialog.getByText("172 KB", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Create project" }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 30_000 });
  await expect(page.getByRole("region", { name: "Mix" }).getByTestId("playback-tag")).toBeVisible({ timeout: 30_000 });
});

test("on a phone, a long file name is cut short, not the details beside it", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, DEV);
  const dialog = await openNewProject(page);
  const input = dialog.getByTestId("add-files-input");
  const fits = () => dialog.evaluate((d) => d.scrollWidth <= d.clientWidth);
  await input.setInputFiles(file("Paper moon with a very long file name final 7.wav", silence(48000, 24, 2)));
  await expect(dialog.getByText("281 KB · WAV · 48 kHz · 24-bit · Stereo")).toBeVisible();
  expect(await fits()).toBe(true);
  await input.setInputFiles(file("Outro.wav", silence(48000, 24, 1)));
  await expect(row(page, "Outro.wav")).toContainText("141 KB · WAV · 48 kHz · 24-bit · Mono");
  expect(await fits()).toBe(true);
});

test("Add tracks, a new version and a round show each file's details", async ({ page }) => {
  await signIn(page, DEV);
  const first = await adminCreateTrack(DEV, `Details ${Date.now()}`);
  adminSql(`update public.tracks set title = 'Headlights' where id = '${first.id}'`);
  await adminAddVersion(DEV, first.id, 1);
  await adminAddVersion(DEV, await adminAddTrack(DEV, first.project_id, "Overpass"), 1);
  await page.goto(`/projects/${first.project_id}?track=${first.id}`);

  const add = await openAddTracks(page, ["tone-1s-24bit.aif", "tone-5s.flac", "tone-5s.mp3", "tone-5s.m4a", "tone-5s.aac"].map(fixture));
  await expect(row(page, "tone-1s-24bit.aif")).toContainText("AIFF · 44.1 kHz · 24-bit · Stereo");
  await expect(row(page, "tone-5s.flac")).toContainText("FLAC · 48 kHz · 24-bit · Stereo");
  // Compressed: no bit depth, and no bit rate before the upload's scan.
  await expect(row(page, "tone-5s.mp3")).toContainText("MP3 · 44.1 kHz · Stereo");
  await expect(row(page, "tone-5s.m4a")).toContainText("M4A (AAC) · 48 kHz · Stereo");
  await expect(row(page, "tone-5s.aac")).toContainText("AAC · 48 kHz · Stereo");
  await add.getByRole("button", { name: "Cancel" }).click();
  await expect(add).toBeHidden();

  const version = await pickNextVersion(page, 2, file("Headlights v2.wav", silence(96000, 24, 2)), "Headlights");
  await expect(version.getByText("563 KB · WAV · 96 kHz · 24-bit · Stereo", { exact: true })).toBeVisible();
  await version.getByRole("button", { name: "Cancel" }).click();
  await expect(version).toBeHidden();

  const heading = page.locator("main h1");
  const dataTransfer = await dragFiles(page, heading, [audio("Headlights v2.wav", silence(48000, 24, 2)), audio("Outro.wav", silence(44100, 16, 1))]);
  await expect(page.getByTestId("drop-badge")).toBeVisible();
  await heading.dispatchEvent("drop", { dataTransfer });
  await page.getByRole("button", { name: "New versions" }).click();
  await expect(row(page, "Headlights v2.wav")).toContainText("281 KB · WAV · 48 kHz · 24-bit · Stereo");
  await expect(row(page, "Outro.wav")).toContainText('86 KB · WAV · 44.1 kHz · 16-bit · Mono · Added at the end as "Outro"');
});
