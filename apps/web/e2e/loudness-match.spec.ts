import { expect, test } from "@playwright/test";
import { signIn } from "./mailpit";
import { adminMixLoudness, isFinishUpload, tamperAction } from "./tamper";
import { formatGainDb, matchGains } from "../src/lib/loudness-rules";
import type { MatchedAudio } from "../src/components/use-loudness-match";
import { choose, DEV, matchSwitch, mixRegion, nodeGainDb, outputRms, play, sineWav, songWith, SONG_URL, versionPanel } from "./loudness-helpers";
import { openAddTrack } from "./projects";

// Loudness-matched playback when switching versions (#91, ADR 0010): gains from matchGains, applied with a Web
// Audio GainNode, which needs crossorigin + storage CORS (here RustFS) or it plays silence.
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
  await openAddTrack(page);
  await page.getByLabel("Title").fill(`Unmeasured ${Date.now()}`);
  // v1 uploaded as before the measurement existed: no loudness numbers.
  await tamperAction(page, isFinishUpload, (a) => {
    const w = a.waveform as Record<string, unknown> | undefined;
    return w ? { ...a, waveform: { ...w, integratedLufs: undefined, samplePeakDbfs: undefined } } : a;
  });
  await page.getByLabel("Mix").setInputFiles({ name: "old.wav", mimeType: "audio/wav", buffer: sineWav(4, -12) });
  await page.getByRole("button", { name: "Add track and upload" }).click();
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

test("a context the browser suspends mid-song is resumed while playing, and left alone while paused", async ({ page }) => {
  await songWith(page, [
    { name: "a.wav", dbfs: -10 },
    { name: "b.wav", dbfs: -2 },
  ]);
  await expect(matchSwitch(page)).toContainText("dB");
  await play(page);
  await expect.poll(() => nodeGainDb(page)).not.toBeNull();
  const ctxState = () => page.locator("audio").evaluate((a: MatchedAudio) => a.__mixdownGain!.context.state);
  const suspend = () => page.locator("audio").evaluate((a: MatchedAudio) => (a.__mixdownGain!.context as AudioContext).suspend());

  // As iOS does on an interruption: suspended while the song plays. A routed song is only audible through the context.
  await suspend();
  await expect.poll(ctxState).toBe("running");
  expect(await outputRms(page)).toBeGreaterThan(0.01);

  // Paused: nothing to keep audible, so it isn't resumed.
  await page.locator("audio").evaluate((a: HTMLAudioElement) => a.pause());
  await suspend();
  await page.waitForTimeout(300);
  expect(await ctxState()).toBe("suspended");
});

test("while the page is hidden (a locked phone), a suspended context is resumed once, not over and over", async ({ page }) => {
  await songWith(page, [
    { name: "a.wav", dbfs: -10 },
    { name: "b.wav", dbfs: -2 },
  ]);
  await expect(matchSwitch(page)).toContainText("dB");
  await play(page);
  await expect.poll(() => nodeGainDb(page)).not.toBeNull();
  const ctxState = () => page.locator("audio").evaluate((a: MatchedAudio) => a.__mixdownGain!.context.state);
  const suspend = () => page.locator("audio").evaluate((a: MatchedAudio) => (a.__mixdownGain!.context as AudioContext).suspend());
  const setVisibility = (v: "hidden" | "visible") =>
    page.evaluate((state) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
      document.dispatchEvent(new Event("visibilitychange"));
    }, v);

  await setVisibility("hidden");
  await suspend();
  await expect.poll(ctxState).toBe("running"); // first suspension while hidden: asked back
  await suspend();
  await page.waitForTimeout(300);
  expect(await ctxState()).toBe("suspended"); // second: left alone until the page is visible
  await setVisibility("visible");
  await expect.poll(ctxState).toBe("running"); // visible again: resumed
  // A new hidden period (the phone locked again) gets its one resume again.
  await setVisibility("hidden");
  await suspend();
  await expect.poll(ctxState).toBe("running");
});
