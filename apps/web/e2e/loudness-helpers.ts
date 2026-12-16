// Shared by the loudness-matching E2E files (#91).
import { expect, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { DEV } from "./users";
import type { MatchedAudio } from "../src/components/use-loudness-match";
import { openAddTrack, TRACK_URL, trackIdOf, uploadNextVersion } from "./projects";

export { DEV }; // per-worker user (#163)
export { TRACK_URL };
/** 16-bit stereo 44.1 kHz, a 1 kHz sine at `dbfs`. */
export function sineWav(seconds: number, dbfs: number): Buffer {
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

export const versionRegion = (page: Page) => page.getByRole("region", { name: "Mix" });
export const matchSwitch = (page: Page) => page.getByRole("switch", { name: /Match loudness/ });
/** The gain beside the switch: a button that opens the match panel (#310). */
export const matchReadout = (page: Page) => page.getByTestId("match-readout");
export const matchPanel = (page: Page) => page.getByRole("dialog", { name: "Loudness match" });
/** A single's Upload button and its upload's status sit in its player (#246). */
export const versionPanel = versionRegion;

export async function trackWith(page: Page, files: { name: string; dbfs: number }[]) {
  await signIn(page, DEV);
  await openAddTrack(page);
  await page.getByLabel("Title").fill(`Match ${Date.now()}`);
  await page.getByLabel("Mix").setInputFiles({ name: files[0].name, mimeType: "audio/wav", buffer: sineWav(6, files[0].dbfs) });
  await page.getByRole("button", { name: "Add track and upload" }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 30_000 });
  for (const [i, f] of files.slice(1).entries()) {
    const n = i + 2;
    await uploadNextVersion(page, n, { name: f.name, mimeType: "audio/wav", buffer: sineWav(6, f.dbfs) });
    await expect(versionPanel(page).getByRole("button", { name: new RegExp(`^Upload v${n + 1} of `) })).toBeVisible({ timeout: 30_000 });
  }
  await untilAudioHolds(page, files.length);
  return trackIdOf(page.url());
}

/**
 * Waits until the page's `<audio>` is version `n`'s (its storage key starts `v<n>-`). After an upload the deck swaps
 * the new version in on a new element; a play() aimed at the element it replaces is lost with it (#722).
 */
export async function untilAudioHolds(page: Page, n: number) {
  await expect(page.locator("audio")).toHaveAttribute("src", new RegExp(`/v${n}-`), { timeout: 15_000 });
}

/** The GainNode's value in dB, or null when no Web Audio graph was built. */
export const nodeGainDb = (page: Page) =>
  page.locator("audio").evaluate((a: MatchedAudio) => (a.__mixdownGain ? 20 * Math.log10(a.__mixdownGain.gain.value) : null));

/** RMS of what comes out of the GainNode over ~300 ms: 0 when CORS failed and Web Audio got silence. */
export const outputRms = (page: Page) =>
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

export async function play(page: Page) {
  // Playwright's Chrome allows play() without a gesture; the hook builds the graph on the play event either way.
  await page.locator("audio").evaluate((a: HTMLAudioElement) => a.play());
  await expect.poll(() => page.locator("audio").evaluate((a: HTMLAudioElement) => !a.paused && a.currentTime > 0.2), { timeout: 15_000 }).toBe(true);
}

export async function choose(page: Page, n: number) {
  await page.getByRole("button", { name: /^Mix version/ }).click();
  await page.getByRole("listbox", { name: "Mix version" }).getByRole("option", { name: new RegExp(`^v${n}\\b`) }).click();
}

