import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { adminMixLoudness, isFinishUpload, tamperAction } from "./tamper";
import { formatGainDb, matchGains } from "../src/lib/loudness-rules";
import type { MatchedAudio } from "../src/components/use-loudness-match";

// Loudness-matched playback when switching versions (#91, ADR 0010): gains from matchGains, applied with a Web
// Audio GainNode, which needs crossorigin + storage CORS (here RustFS) or it plays silence.
const DEV = "dev@example.test";
const SONG_URL = /\/songs\/([0-9a-f-]{36})$/;

/** 16-bit stereo 44.1 kHz, a 1 kHz sine at `dbfs`. */
function sineWav(seconds: number, dbfs: number): Buffer {
  const rate = 44100, frames = rate * seconds, amp = Math.round(32767 * Math.pow(10, dbfs / 20));
  const b = Buffer.alloc(44 + frames * 4);
  b.write("RIFF", 0); b.writeUInt32LE(36 + frames * 4, 4); b.write("WAVE", 8);
  b.write("fmt ", 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(frames * 4, 40);
  for (let f = 0; f < frames; f++) {
    const v = Math.round(amp * Math.sin((2 * Math.PI * 1000 * f) / rate));
    b.writeInt16LE(v, 44 + f * 4);
    b.writeInt16LE(v, 46 + f * 4);
  }
  return b;
}

const mixRegion = (page: Page) => page.getByRole("region", { name: "Mix" });
const matchSwitch = (page: Page) => page.getByRole("switch", { name: /Match loudness/ });
const versionPanel = (page: Page) => page.getByRole("region", { name: "Upload new version" });

async function songWith(page: Page, files: { name: string; dbfs: number }[]) {
  await signIn(page, DEV);
  await page.goto("/songs/new");
  await page.getByLabel("Title").fill(`Match ${Date.now()}`);
  await page.getByLabel("Mix").setInputFiles({ name: files[0].name, mimeType: "audio/wav", buffer: sineWav(6, files[0].dbfs) });
  await page.getByRole("button", { name: "Create song and upload" }).click();
  await expect(page).toHaveURL(SONG_URL, { timeout: 30_000 });
  for (const [i, f] of files.slice(1).entries()) {
    const n = i + 2;
    await versionPanel(page).getByLabel(`Mix for v${n}`).setInputFiles({ name: f.name, mimeType: "audio/wav", buffer: sineWav(6, f.dbfs) });
    await versionPanel(page).getByRole("button", { name: `Upload v${n}` }).click();
    await expect(versionPanel(page).getByText(`Uploaded ${f.name}.`)).toBeVisible({ timeout: 30_000 });
  }
  return SONG_URL.exec(page.url())![1];
}

/** The GainNode's value in dB, or null when no Web Audio graph was built. */
const nodeGainDb = (page: Page) =>
  page.locator("audio").evaluate((a: MatchedAudio) => (a.__mixdownGain ? 20 * Math.log10(a.__mixdownGain.gain.value) : null));

/** RMS of what comes out of the GainNode over ~300 ms: 0 when CORS failed and Web Audio got silence. */
const outputRms = (page: Page) =>
  page.locator("audio").evaluate(async (a: MatchedAudio) => {
    const g = a.__mixdownGain!;
    const an = g.context.createAnalyser();
    an.fftSize = 2048;
    g.connect(an);
    let max = 0;
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 30));
      const buf = new Float32Array(an.fftSize);
      an.getFloatTimeDomainData(buf);
      max = Math.max(max, Math.sqrt(buf.reduce((s, x) => s + x * x, 0) / buf.length));
    }
    g.disconnect(an);
    return max;
  });

async function play(page: Page) {
  // Playwright's Chrome allows play() without a gesture; the hook builds the graph on the play event either way.
  await page.locator("audio").evaluate((a: HTMLAudioElement) => a.play());
  await expect.poll(() => page.locator("audio").evaluate((a: HTMLAudioElement) => !a.paused && a.currentTime > 0.2), { timeout: 15_000 }).toBe(true);
}

async function choose(page: Page, n: number) {
  await page.getByRole("button", { name: /^Mix version/ }).click();
  await page.getByRole("listbox", { name: "Mix version" }).getByRole("option", { name: new RegExp(`^v${n}\\b`) }).click();
}

test("two measured versions: matched by default, gains follow matchGains, audio really plays, and the switch is remembered", async ({ page, browser }) => {
  const songId = await songWith(page, [
    { name: "quiet.wav", dbfs: -10 },
    { name: "loud.wav", dbfs: -2 },
  ]);
  const rows = await adminMixLoudness(songId);
  const { gains } = matchGains(rows);
  expect(gains).not.toBeNull();
  const [v1, v2] = rows;
  // Stereo sines measure ~3 LU above their peak, so each can rise to −1 dBFS (+1 and +9 dB) and both land on the
  // same level: neither the ceiling nor the +12 dB cap cuts in (unit tests cover those).
  expect(gains![v2.id]).toBeCloseTo(1, 0);
  expect(gains![v1.id]).toBeCloseTo(9, 0);

  // Opens on v2 (the newest, current).
  await expect(matchSwitch(page)).toHaveAttribute("aria-checked", "true");
  await expect(matchSwitch(page)).toContainText(formatGainDb(gains![v2.id]));
  expect(await nodeGainDb(page)).toBeNull(); // no graph until the first Play
  await play(page);
  await expect.poll(() => nodeGainDb(page)).toBeCloseTo(gains![v2.id], 1);
  expect(await outputRms(page)).toBeGreaterThan(0.01); // not silence: CORS works against RustFS

  // Switching to v1 ramps to its gain, keeping playback.
  await choose(page, 1);
  await expect(matchSwitch(page)).toContainText(formatGainDb(gains![v1.id]));
  await expect.poll(() => nodeGainDb(page), { timeout: 15_000 }).toBeCloseTo(gains![v1.id], 1);
  const rmsV1 = await outputRms(page);
  // A sine's RMS is its peak − 3 dB: the −10 dBFS mix comes out at −10 + gain.
  expect(20 * Math.log10(rmsV1)).toBeCloseTo(-10 + gains![v1.id] - 3.01, 0);

  // Off: real level (0 dB), and the label says so. Remembered after a reload.
  await matchSwitch(page).click();
  await expect(matchSwitch(page)).toHaveAttribute("aria-checked", "false");
  await expect(matchSwitch(page)).toContainText("real level");
  await expect.poll(() => nodeGainDb(page)).toBeCloseTo(0, 1);
  await page.reload();
  await expect(matchSwitch(page)).toHaveAttribute("aria-checked", "false");

  // The client sees the switch and gets the gains, but not the LUFS and peak numbers.
  const panel = page.getByRole("region", { name: "Share with client" });
  await panel.getByRole("button", { name: "Create share link" }).click();
  const sharePath = new URL(await panel.getByLabel("Share link").inputValue()).pathname;
  const ctx = await browser.newContext();
  const client = await ctx.newPage();
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/listen\//);
  await expect(matchSwitch(client)).toContainText(formatGainDb(gains![v2.id]));
  await expect(client.getByTestId("loudness-stats")).toHaveCount(0);
  await client.reload(); // a full load, so the HTML carries the page's serialized props
  await expect(matchSwitch(client)).toBeVisible();
  const html = await client.content();
  expect(html).toContain("gain_db");
  expect(html).not.toContain("integrated_lufs");
  expect(html).not.toContain("sample_peak_dbfs");
  await play(client);
  await expect.poll(() => nodeGainDb(client)).toBeCloseTo(gains![v2.id], 1);
  expect(await outputRms(client)).toBeGreaterThan(0.01);
  await ctx.close();
});

test("one version: no switch, no Web Audio graph, and it still plays with crossorigin set", async ({ page }) => {
  await songWith(page, [{ name: "only.wav", dbfs: -12 }]);
  await expect(page.locator("audio")).toHaveAttribute("crossorigin", "anonymous");
  await expect(matchSwitch(page)).toHaveCount(0);
  await play(page);
  expect(await nodeGainDb(page)).toBeNull();
  await expect(page.getByTestId("match-unmeasured")).toHaveCount(0);
});

test("an unmeasured version turns matching off for the song, and the studio is told which", async ({ page }) => {
  await signIn(page, DEV);
  await page.goto("/songs/new");
  await page.getByLabel("Title").fill(`Unmeasured ${Date.now()}`);
  // v1 uploaded as before the measurement existed: no loudness numbers.
  await tamperAction(page, isFinishUpload, (a) => {
    const w = a.waveform as Record<string, unknown> | undefined;
    return w ? { ...a, waveform: { ...w, integratedLufs: undefined, samplePeakDbfs: undefined } } : a;
  });
  await page.getByLabel("Mix").setInputFiles({ name: "old.wav", mimeType: "audio/wav", buffer: sineWav(4, -12) });
  await page.getByRole("button", { name: "Create song and upload" }).click();
  await expect(page).toHaveURL(SONG_URL, { timeout: 30_000 });
  await page.unrouteAll({ behavior: "wait" });
  await versionPanel(page).getByLabel("Mix for v2").setInputFiles({ name: "new.wav", mimeType: "audio/wav", buffer: sineWav(4, -6) });
  await versionPanel(page).getByRole("button", { name: "Upload v2" }).click();
  await expect(versionPanel(page).getByText("Uploaded new.wav.")).toBeVisible({ timeout: 30_000 });

  await expect(matchSwitch(page)).toHaveCount(0);
  await expect(mixRegion(page).getByTestId("match-unmeasured")).toContainText("v1 was uploaded before loudness was measured");
  await play(page);
  expect(await nodeGainDb(page)).toBeNull();
});

