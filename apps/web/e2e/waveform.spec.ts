import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import { signIn } from "./mailpit";
import { adminVersionFileInfo, adminVersionWaveform, isFinishUpload, tamperAction } from "./tamper";
import { createProjectLink, unscannableMp3, wavHeader } from "./share";
import { DEV } from "./users";
import { openAddTrack, TRACK_URL, trackIdOf } from "./projects";

// Waveform peaks + duration measured in the browser at upload (ADR 0010, issue #45).
// Each test here sets up its own tracks, so none depends on another: Playwright spreads them over the workers
// instead of running the whole file on one, which would leave that worker finishing alone (#446).
test.describe.configure({ mode: "parallel" });
const FIXTURES = path.join(__dirname, "fixtures");

/**
 * 24-bit stereo 48 kHz, 10 s: silence for the first 5 s, then a square wave at half scale in the RIGHT
 * channel only (so the scan must take the louder channel), with a JUNK chunk before fmt (as Pro Tools
 * and others write) so the scan must walk chunks rather than assume a 44-byte header.
 */
function quietThenLoudWav(): Buffer {
  const rate = 48000, seconds = 10, frames = rate * seconds;
  const data = Buffer.alloc(frames * 6);
  for (let f = rate * 5; f < frames; f++) data.writeIntLE(f % 100 < 50 ? 4194304 : -4194304, f * 6 + 3, 3);
  const h = wavHeader(data.length, 2, rate, 24);
  const junk = Buffer.alloc(8 + 26);
  junk.write("JUNK", 0); junk.writeUInt32LE(26, 4);
  const riff = Buffer.concat([h.subarray(0, 12), junk, h.subarray(12), data]);
  riff.writeUInt32LE(riff.length - 8, 4);
  return riff;
}

async function upload(page: Page, title: string, file: Parameters<Page["setInputFiles"]>[1]) {
  await openAddTrack(page);
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Mix").setInputFiles(file);
  await page.getByRole("button", { name: "Add track and upload" }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 120_000 });
  return trackIdOf(page.url());
}

test("upload measures the duration and peaks, and the track page draws the waveform", async ({ page }) => {
  await signIn(page, DEV);
  const trackId = await upload(page, `Waveform ${Date.now()}`, {
    name: "quiet then loud.wav", mimeType: "audio/wav", buffer: quietThenLoudWav(),
  });

  const stored = await adminVersionWaveform(trackId);
  expect(stored.duration_ms).toBe(10_000);
  expect(stored.peaks).toHaveLength(2000);
  expect(Math.max(...stored.peaks!.slice(0, 990))).toBe(0); // first half silent
  expect(Math.min(...stored.peaks!.slice(1010))).toBeCloseTo(0.5, 2); // second half at half scale
  // Loudness (#65): one value per peak, silence at the −70 floor, the steady tone steady.
  expect(stored.loudness).toHaveLength(2000);
  expect(new Set(stored.loudness!.slice(0, 990))).toEqual(new Set([-70]));
  const tone = stored.loudness!.slice(1010);
  expect(Math.min(...tone)).toBeGreaterThan(-12);
  // 0.5 not 0: a 480 Hz square wave doesn't divide evenly into 5 ms slices, and the filters ring on each edge.
  expect(Math.max(...tone) - Math.min(...tone)).toBeLessThanOrEqual(0.5);
  // #114: the square wave at half scale peaks at exactly −6.0 dBFS; the first half's silence is gated out.
  expect(stored.sample_peak_dbfs).toBe(-6);
  expect(stored.integrated_lufs).toBeGreaterThan(-12);
  expect(stored.integrated_lufs).toBeLessThan(0);

  const version = page.getByRole("region", { name: "Mix" });
  await expect(version).toContainText("0:10");
  // The numbers (#114, #190), in the stored form, behind Stats (#226 B).
  await page.getByTestId("version-stats").click();
  const stats = page.getByRole("dialog", { name: "This version's stats" });
  await expect(stats.getByTestId("stat-integrated")).toHaveText(`IntegratedLUFS-I${stored.integrated_lufs!.toFixed(1).replace("-", "−")} LUFS`);
  await expect(stats.getByTestId("stat-sample-peak")).toHaveText("Sample peak−6.0 dBFS");
  // A square wave rings between its samples, so its true peak (−4.0 dBTP) is above its sample peak; its DR is about −3 (TT method,
  // ADR 0010): the 5 s of silence leave three 3 s blocks, the loudest all tone.
  await expect(stats.getByTestId("stat-true-peak")).toHaveText("True peak−4.0 dBTP");
  await expect(stats.getByTestId("stat-dr")).toHaveText("Dynamic rangeDRDR−3");
  // File info (#505): read from the WAV's header, the FILE group first.
  expect(await adminVersionFileInfo(trackId)).toEqual({
    sample_rate: 48000, channels: 2, source_sample_format: "int", source_bits: 24, bit_rate_kbps: null,
  });
  await expect(stats.getByTestId("stats-group-file")).toHaveText("FileFormatWAVSample rate48 kHzBit depth24-bitChannelsStereo");
  await expect(page.getByTestId("waveform")).toHaveAttribute("data-ready", "true");
});

test("clicking the waveform seeks, and the file is never fetched whole", async ({ page }) => {
  await signIn(page, DEV);
  await upload(page, `Seek ${Date.now()}`, { name: "seek.wav", mimeType: "audio/wav", buffer: quietThenLoudWav() });

  // wavesurfer would fetch() the file to decode it if it had no peaks; the <audio> element only
  // makes media (range) requests.
  const fetches: string[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname.endsWith(".wav") &&["fetch", "xhr"].includes(r.resourceType())) fetches.push(r.url());
  });
  await page.reload();
  const wave = page.getByTestId("waveform");
  await expect(wave).toHaveAttribute("data-ready", "true");

  const box = (await wave.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.75, box.y + box.height / 2);
  await expect
    .poll(() => page.locator("audio").evaluate((a: HTMLAudioElement) => a.currentTime))
    .toBeCloseTo(7.5, 0);
  expect(fetches).toEqual([]);
});

test("a file the browser can't scan still uploads, with the plain player", async ({ page }) => {
  await signIn(page, DEV);
  // Not really an MP3, so decoding fails: the upload must not.
  const trackId = await upload(page, `No scan ${Date.now()}`, unscannableMp3());
  expect(await adminVersionWaveform(trackId)).toEqual({ duration_ms: null, peaks: null, loudness: null, integrated_lufs: null, sample_peak_dbfs: null });
  await expect(page.getByRole("region", { name: "Mix" }).getByTestId("play-pause")).toBeVisible();
  await expect(page.getByTestId("waveform")).toHaveCount(0);
  // An empty well keeps the player where it is (#311). These bytes aren't audio, so it can't play either: the message
  // sits in that well (#38).
  await expect(page.getByTestId("waveform-missing").getByTestId("playback-problem")).toContainText("v1's file can't be played.");
  await page.getByTestId("version-stats").click();
  await expect(page.getByTestId("loudness-stats")).toContainText("Not measured");
});

test("a tampered waveform is dropped by the server, and the upload still succeeds", async ({ page }) => {
  await signIn(page, DEV);
  await tamperAction(page, isFinishUpload, (a) => ({ ...a, waveform: { durationMs: 10_000, peaks: [0.5, 7, "x"] } }));
  const trackId = await upload(page, `Tampered ${Date.now()}`, {
    name: "t.wav", mimeType: "audio/wav", buffer: quietThenLoudWav(),
  });
  expect(await adminVersionWaveform(trackId)).toEqual({ duration_ms: null, peaks: null, loudness: null, integrated_lufs: null, sample_peak_dbfs: null });

  // It plays without a waveform: the empty well is still the seek slider (#105), and its text stays readable.
  const well = page.getByTestId("waveform-missing");
  await expect(well.getByText("No waveform for this version")).toBeVisible();
  const seek = page.getByRole("slider", { name: "Seek" });
  await expect(seek).toHaveAttribute("aria-valuetext", /of 0:10$/);
  const t = () => page.locator("audio").evaluate((a: HTMLAudioElement) => a.currentTime);
  await seek.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(t).toBeCloseTo(5, 1);
  const box = (await well.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.9, box.y + box.height / 2);
  await expect.poll(t).toBeCloseTo(9, 0);
});

test("an MP3 gets a waveform too", async ({ page }) => {
  await signIn(page, DEV);
  const trackId = await upload(page, `MP3 wave ${Date.now()}`, path.join(FIXTURES, "tone-5s.mp3"));
  const stored = await adminVersionWaveform(trackId);
  expect(stored.duration_ms).toBeGreaterThan(4900); // encoder padding adds a few ms
  expect(stored.duration_ms).toBeLessThan(5200);
  expect(stored.peaks).toHaveLength(2000);
  expect(stored.loudness).toHaveLength(2000);
  // File info (#505): the MP3's own rate from its first frame, and its average bit rate (ffprobe: 32 kbps), no depth.
  const info = await adminVersionFileInfo(trackId);
  expect(info).toMatchObject({ sample_rate: 44100, channels: 2, source_sample_format: null, source_bits: null });
  expect(info.bit_rate_kbps).toBeGreaterThanOrEqual(31);
  expect(info.bit_rate_kbps).toBeLessThanOrEqual(34);
  await page.getByTestId("version-stats").click();
  await expect(page.getByTestId("stat-bit-rate")).toHaveText(`Bit rateaverage${info.bit_rate_kbps} kbps`);
  await expect(page.getByTestId("waveform")).toHaveAttribute("data-ready", "true");
});

test("tampered file info is dropped field by field, and the upload still succeeds", async ({ page }) => {
  await signIn(page, DEV);
  // An 8 Hz rate, a 16-bit float, and a bit rate on a WAV: each is refused alone (#505); the channels stay.
  await tamperAction(page, isFinishUpload, (a) => ({
    ...a,
    fileInfo: { sampleRate: 8, channels: 2, sampleFormat: "float", bits: 16, bitRateKbps: 320 },
  }));
  const trackId = await upload(page, `Tampered info ${Date.now()}`, { name: "ti.wav", mimeType: "audio/wav", buffer: quietThenLoudWav() });
  expect(await adminVersionFileInfo(trackId)).toEqual({
    sample_rate: null, channels: 2, source_sample_format: null, source_bits: null, bit_rate_kbps: null,
  });
});

test("tampered loudness is dropped, and the waveform falls back to the peaks", async ({ page }) => {
  await signIn(page, DEV);
  // One value short of the peaks, and one out of range: either alone drops the loudness (#65).
  await tamperAction(page, isFinishUpload, (a) => {
    const w = a.waveform as { durationMs: number; peaks: number[]; loudness: number[] };
    return { ...a, waveform: { ...w, loudness: [99, ...w.loudness.slice(2)] } };
  });
  const trackId = await upload(page, `Tampered loudness ${Date.now()}`, {
    name: "tl.wav", mimeType: "audio/wav", buffer: quietThenLoudWav(),
  });
  const stored = await adminVersionWaveform(trackId);
  expect(stored.peaks).toHaveLength(2000);
  expect(stored.loudness).toBeNull();
  // The whole-version numbers weren't tampered with, so they're kept.
  expect(stored.sample_peak_dbfs).toBe(-6);
  await expect(page.getByTestId("waveform")).toHaveAttribute("data-ready", "true");
});

test("a long MP3 is not decoded, however small the file (decoded size cap)", async ({ page }) => {
  await signIn(page, DEV);
  // 15 min at 8 kbps is under 1 MB but would decode to ~300 MB of PCM (PR #60 re-review).
  let decoded = false;
  await page.exposeFunction("__decodeCalled", () => (decoded = true));
  await page.addInitScript(() => {
    const original = OfflineAudioContext.prototype.decodeAudioData;
    OfflineAudioContext.prototype.decodeAudioData = function (this: OfflineAudioContext, ...args) {
      (window as unknown as { __decodeCalled: () => void }).__decodeCalled();
      return original.apply(this, args as Parameters<typeof original>);
    } as typeof original;
  });
  const trackId = await upload(page, `Long MP3 ${Date.now()}`, path.join(FIXTURES, "tone-15min-8kbps.mp3"));
  expect(await adminVersionWaveform(trackId)).toEqual({ duration_ms: null, peaks: null, loudness: null, integrated_lufs: null, sample_peak_dbfs: null });
  expect(decoded).toBe(false);
});

test("a peak too small for Postgres `real` is rounded, not a failed upload", async ({ page }) => {
  await signIn(page, DEV);
  // 1e-50 passes a 0–1 range check but Postgres rejects it as "out of range for type real" (PR #60 review).
  await tamperAction(page, isFinishUpload, (a) => ({ ...a, waveform: { durationMs: 10_000, peaks: [1e-50, 0.5] } }));
  const trackId = await upload(page, `Tiny peak ${Date.now()}`, {
    name: "tiny.wav", mimeType: "audio/wav", buffer: quietThenLoudWav(),
  });
  expect(await adminVersionWaveform(trackId)).toEqual({
    duration_ms: 10_000, peaks: [0, 0.5], loudness: null, integrated_lufs: null, sample_peak_dbfs: null,
  });
});

test("a scan that never finishes doesn't hold up the upload", async ({ page }) => {
  test.setTimeout(60_000);
  // Some decoders have returned promises that never settle on odd input (PR #60 review).
  await page.addInitScript(() => {
    OfflineAudioContext.prototype.decodeAudioData = () => new Promise<AudioBuffer>(() => {});
  });
  // The 10 s grace (SCAN_GRACE_MS) is real for users; here the page's clock jumps over it once the upload is done (#447).
  await page.clock.install();
  await signIn(page, DEV);
  // A real MP3, so the scan gets past the metadata read to the decoder.
  const uploaded = upload(page, `Stuck scan ${Date.now()}`, path.join(FIXTURES, "tone-5s.mp3"));
  await expect(page.getByText("Finishing…")).toBeVisible({ timeout: 30_000 });
  await page.clock.fastForward(10_000);
  const trackId = await uploaded;
  expect(await adminVersionWaveform(trackId)).toEqual({ duration_ms: null, peaks: null, loudness: null, integrated_lufs: null, sample_peak_dbfs: null });
});

test("the client's listen page draws the waveform too", async ({ page, browser }) => {
  await signIn(page, DEV);
  await upload(page, `Client wave ${Date.now()}`, { name: "c.wav", mimeType: "audio/wav", buffer: quietThenLoudWav() });
  const { sharePath } = await createProjectLink(page);

  const ctx = await browser.newContext();
  const client = await ctx.newPage();
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/review\//);
  await expect(client.getByRole("region", { name: "Mix" })).toContainText("0:10");
  await expect(client.getByTestId("waveform")).toHaveAttribute("data-ready", "true");
  await ctx.close();
});
