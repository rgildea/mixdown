import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { signIn } from "./mailpit";
import { clientPage, createProjectLink } from "./share";
import { adminVersionWaveform } from "./tamper";
import { DEV } from "./users";
import { openAddTrack, trackIdOf, TRACK_URL } from "./projects";

// FLAC, AAC and M4A uploads (#24, ADR 0003, ADR 0021): each one uploads, gets a waveform and loudness, and plays as
// uploaded for the engineer and for the client on the review link. Fixtures are generated 5 s tones (440 Hz, 48 kHz
// stereo, peak −12 dBFS; `ffmpeg -f lavfi -i "aevalsrc=0.25*sin(2*PI*440*t)|…:s=48000:d=5"`), not music.
const FIXTURES = path.join(__dirname, "fixtures");

const plays = async (page: Page) => {
  const audio = page.locator("audio").first();
  await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => a.duration), { timeout: 15_000 }).toBeCloseTo(5, 0);
  await audio.evaluate((a: HTMLAudioElement) => { a.muted = true; return a.play(); });
  await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThan(0.2);
};

// What's playing (#227): FLAC plays as uploaded, lossless; an M4A is checked to hold AAC.
const TAG: Record<string, string> = { "tone-5s.flac": "Lossless", "tone-5s.aac": "AAC", "tone-5s.m4a": "AAC" };

for (const file of ["tone-5s.flac", "tone-5s.aac", "tone-5s.m4a"]) {
  test(`${path.extname(file).slice(1).toUpperCase()} uploads, is measured, and plays for the engineer and the client`, async ({ page, browser }) => {
    await signIn(page, DEV);
    await openAddTrack(page);
    await page.getByLabel("Title").fill(`Format ${file} ${Date.now()}`);
    await page.getByLabel("Mix").setInputFiles(path.join(FIXTURES, file));
    await expect(page.getByText(`Ready to upload: ${file}`)).toBeVisible();
    await page.getByRole("button", { name: "Add track and upload" }).click();
    await expect(page).toHaveURL(TRACK_URL, { timeout: 30_000 });
    await expect(page.getByRole("region", { name: "Mix" })).toContainText(path.parse(file).name); // the name; the file is the same (#405)
    await expect(page.getByTestId("playback-tag")).toHaveText(TAG[file]);

    const stored = await adminVersionWaveform(trackIdOf(page.url()));
    expect(stored.duration_ms).toBeGreaterThan(4900); // AAC encoder priming adds a few ms
    expect(stored.duration_ms).toBeLessThan(5200);
    expect(stored.peaks).toHaveLength(2000);
    // ffmpeg's ebur128 reads these fixtures as −12.7 LUFS integrated, sample peak −12.0 dBFS.
    expect(stored.integrated_lufs).toBeGreaterThan(-14);
    expect(stored.integrated_lufs).toBeLessThan(-11.5);
    expect(stored.sample_peak_dbfs).toBeCloseTo(-12, 0);
    await expect(page.getByTestId("waveform")).toHaveAttribute("data-ready", "true");
    await plays(page);

    const { sharePath } = await createProjectLink(page);
    const { ctx, page: client } = await clientPage(browser);
    await client.goto(sharePath);
    await client.getByRole("button", { name: "Listen" }).click();
    await expect(client).toHaveURL(/\/review\//);
    await expect(client.getByTestId("playback-tag")).toHaveText(TAG[file]);
    await plays(client);
    await ctx.close();
  });
}

test("an Apple Lossless M4A is refused when picked, with what to export instead", async ({ page }) => {
  await signIn(page, DEV);
  await openAddTrack(page);
  await page.getByLabel("Mix").setInputFiles(path.join(FIXTURES, "tone-1s-alac.m4a"));
  await expect(page.getByText("This M4A is Apple Lossless. Export it as WAV, FLAC or AIFF, or as AAC.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add track and upload" })).toBeDisabled();
});

test("a file whose content doesn't match its extension is refused when picked", async ({ page }) => {
  await signIn(page, DEV);
  await openAddTrack(page);
  // An MP3 renamed to .flac.
  await page.getByLabel("Mix").setInputFiles({ name: "mix.flac", mimeType: "audio/flac", buffer: Buffer.from("ID3\u0004\0\0\0\0\0\0junk") });
  await expect(page.getByText("This doesn't look like a FLAC file inside. Export it again as WAV, AIFF, FLAC, MP3, AAC or M4A.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add track and upload" })).toBeDisabled();
  // Picking a real file afterwards clears the error.
  await page.getByLabel("Mix").setInputFiles(path.join(FIXTURES, "tone-5s.flac"));
  await expect(page.getByText("Ready to upload: tone-5s.flac")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add track and upload" })).toBeEnabled();
});

test("a FLAC with an ID3 tag in front is refused when picked: Firefox can't play it (#318)", async ({ page }) => {
  await signIn(page, DEV);
  await openAddTrack(page);
  const tag = Buffer.concat([Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 1, 0]), Buffer.alloc(128)]); // ID3v2.4, 128 bytes
  const flac = Buffer.concat([tag, readFileSync(path.join(FIXTURES, "tone-5s.flac"))]);
  await page.getByLabel("Mix").setInputFiles({ name: "tagged.flac", mimeType: "audio/flac", buffer: flac });
  await expect(page.getByText("This FLAC has an ID3 tag in front of the audio, which Firefox can't play.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add track and upload" })).toBeDisabled();
});
