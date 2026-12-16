import { expect, test } from "@playwright/test";
import { signIn } from "./mailpit";
import { createProjectLink } from "./share";
import { adminVersionLoudness, isFinishUpload, tamperAction } from "./tamper";
import { formatGainDb, formatLevel, matchGains } from "../src/lib/loudness-rules";
import type { MatchedAudio } from "../src/components/use-loudness-match";
import { uploadNextVersion } from "./projects";
import { choose, DEV, matchPanel, matchReadout, matchSwitch, versionRegion, nodeGainDb, outputRms, play, sineWav, trackWith, TRACK_URL, untilAudioHolds, versionPanel } from "./loudness-helpers";
import { openAddTrack } from "./projects";

// Loudness-matched playback when switching versions (#91, #310, ADR 0010): gains from matchGains, applied with a Web
// Audio GainNode, which needs crossorigin + storage CORS (here RustFS) or it plays silence.
test("two measured versions: matched by default, the loudest stays at 0 dB, audio really plays, and the switch is remembered", async ({ page, browser }) => {
  const trackId = await trackWith(page, [
    { name: "quiet.wav", dbfs: -10 },
    { name: "loud.wav", dbfs: -2 },
  ]);
  const rows = await adminVersionLoudness(trackId);
  const { gains } = matchGains(rows);
  expect(gains).not.toBeNull();
  const [v1, v2] = rows;
  // Stereo sines measure ~3 LU above their peak. v2 is the loudest, so it stays at 0 dB (#310: before, it was raised
  // +1 dB to the shared ceiling); v1 has 9 dB of headroom and needs ~8 to meet it (unit tests cover the other cases).
  expect(gains![v2.id]).toBe(0);
  expect(gains![v1.id]).toBeCloseTo(8, 0);

  // Opens on v2 (the newest, current).
  await expect(matchSwitch(page)).toHaveAttribute("aria-checked", "true");
  await expect(matchReadout(page)).toContainText(formatGainDb(gains![v2.id]));
  expect(await nodeGainDb(page)).toBeNull(); // no graph until the first Play
  await play(page);
  await expect.poll(() => nodeGainDb(page)).toBeCloseTo(gains![v2.id], 1);
  expect(await outputRms(page)).toBeGreaterThan(0.01); // not silence: CORS works against RustFS

  // Switching to v1 ramps to its gain, keeping playback.
  await choose(page, 1);
  await expect(matchReadout(page)).toContainText(formatGainDb(gains![v1.id]));
  await expect.poll(() => nodeGainDb(page), { timeout: 15_000 }).toBeCloseTo(gains![v1.id], 1);
  const rmsV1 = await outputRms(page);
  // A sine's RMS is its peak − 3 dB: the −10 dBFS mix comes out at −10 + gain.
  expect(20 * Math.log10(rmsV1)).toBeCloseTo(-10 + gains![v1.id] - 3.01, 0);

  // Off: real level (0 dB), and the label says so. Remembered after a reload.
  await matchSwitch(page).click();
  await expect(matchSwitch(page)).toHaveAttribute("aria-checked", "false");
  await expect(matchReadout(page)).toContainText("real level");
  await expect.poll(() => nodeGainDb(page)).toBeCloseTo(0, 1);
  await page.reload();
  await expect(matchSwitch(page)).toHaveAttribute("aria-checked", "false");

  // The client sees the switch and the same panel, numbers included (#310: until then they got only the gains).
  const { sharePath } = await createProjectLink(page);
  const ctx = await browser.newContext();
  const client = await ctx.newPage();
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/review\//);
  await expect(matchReadout(client)).toContainText(formatGainDb(gains![v2.id]));
  await matchReadout(client).click();
  await expect(matchPanel(client).getByTestId("match-reason")).toHaveText(["Loudest version: plays as uploaded.", "Raised to the target."]);
  await expect(matchPanel(client).getByTestId("match-row").first()).toContainText(formatLevel(v2.integrated_lufs!));
  await client.keyboard.press("Escape");
  await expect(matchPanel(client)).toHaveCount(0);
  await play(client);
  await expect.poll(() => nodeGainDb(client)).toBeCloseTo(gains![v2.id], 1);
  expect(await outputRms(client)).toBeGreaterThan(0.01);
  await ctx.close();
});

test("the readout opens a panel over the player with the target and each version's reason, without moving the player", async ({ page }) => {
  // v2 peaks at −0.5 dBFS: louder, and no headroom. v1 (−10 dBFS) can come up only 9 dB, short of v2, so v2 is lowered
  // to meet it (#310's "the louder one is lowered" case).
  const trackId = await trackWith(page, [
    { name: "quiet.wav", dbfs: -10 },
    { name: "hot.wav", dbfs: -0.5 },
  ]);
  const rows = await adminVersionLoudness(trackId);
  const { gains, match } = matchGains(rows);
  const [v1, v2] = rows;
  expect(gains![v1.id]).toBe(9);
  expect(gains![v2.id]).toBeLessThan(0);
  await expect(matchReadout(page)).toContainText(formatGainDb(gains![v2.id]));
  await expect(matchReadout(page)).toHaveAttribute("aria-expanded", "false");

  const player = versionRegion(page);
  const before = await player.boundingBox();
  await matchReadout(page).click();
  const panel = matchPanel(page);
  await expect(panel).toBeVisible();
  await expect(matchReadout(page)).toHaveAttribute("aria-expanded", "true");
  await expect(panel.getByTestId("match-target")).toHaveText(`Target ${formatLevel(match!.target)} LUFS`);
  await expect(panel.getByTestId("match-target-note")).toHaveText("As loud as v1 can be raised before its true peak passes −1 dBTP.");
  // Newest first; the version playing (v2) is marked.
  await expect(panel.getByTestId("match-row").first()).toHaveAttribute("data-version", "2");
  await expect(panel.getByTestId("match-row").first()).toHaveAttribute("aria-current", "true");
  await expect(panel.getByTestId("match-reason")).toHaveText([
    "Lowered to meet v1, which has only 9.0 dB of headroom.",
    "Raised by all its headroom: its true peak now sits at −1.0 dBTP.",
  ]);
  await expect(panel.getByTestId("match-row").nth(1)).toContainText("−10.0"); // v1's true peak (#190; a 1 kHz sine's equals its sample peak)
  await expect(panel.getByTestId("match-row").nth(1)).toContainText("+9.0 dB");
  // It floats: the player keeps its height (#311).
  expect((await player.boundingBox())!.height).toBe(before!.height);

  // A second press closes it; a click outside closes it; Esc closes it and returns focus to the readout.
  await matchReadout(page).click();
  await expect(panel).toHaveCount(0);
  await matchReadout(page).click();
  await page.getByRole("heading", { name: /Comments/ }).click();
  await expect(panel).toHaveCount(0);
  await matchReadout(page).focus();
  await page.keyboard.press("Enter");
  await expect(panel).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(matchReadout(page)).toBeFocused();

  // Off: the readout says "real level", and the panel says every version plays as uploaded.
  await matchSwitch(page).click();
  await expect(matchReadout(page)).toContainText("real level");
  await matchReadout(page).click();
  await expect(panel).toContainText("Off: every version plays as uploaded.");
  await page.keyboard.press("Escape");

  // A phone in landscape: too short for the panel above or below, so it's capped to the window and scrolls inside.
  await page.setViewportSize({ width: 667, height: 375 });
  await matchReadout(page).scrollIntoViewIfNeeded();
  await matchReadout(page).click();
  const box = (await panel.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(375);
  // The panel has focus when it opens, so the keyboard alone can scroll it to the footnote (Safari needs the focus).
  await expect(panel).toBeFocused();
  const footnote = panel.getByText(/stop at \+12 dB/);
  const scrollTop = () => panel.evaluate((el) => el.scrollTop);
  expect(await panel.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true); // capped: it scrolls
  expect(await scrollTop()).toBe(0);
  await page.keyboard.press("End");
  await expect.poll(scrollTop).toBeGreaterThan(0);
  await expect(footnote).toBeInViewport({ ratio: 1 });
});

test("one version: no switch, and it plays through the graph at 0 dB (the live meter's tap, #191) with crossorigin set", async ({ page }) => {
  await trackWith(page, [{ name: "only.wav", dbfs: -12 }]);
  await expect(page.locator("audio")).toHaveAttribute("crossorigin", "anonymous");
  await expect(matchSwitch(page)).toHaveCount(0);
  await play(page);
  await expect.poll(() => nodeGainDb(page)).toBeCloseTo(0, 1);
  expect(await outputRms(page)).toBeGreaterThan(0.01);
  await expect(page.getByTestId("match-unmeasured")).toHaveCount(0);
});

test("an unmeasured version turns matching off for the track, and the studio is told which", async ({ page }) => {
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
  await expect(page).toHaveURL(TRACK_URL, { timeout: 30_000 });
  await page.unrouteAll({ behavior: "wait" });
  await uploadNextVersion(page, 2, { name: "new.wav", mimeType: "audio/wav", buffer: sineWav(4, -6) });
  await expect(versionPanel(page).getByRole("button", { name: /^Upload v3 of / })).toBeVisible({ timeout: 30_000 });

  await expect(matchSwitch(page)).toHaveCount(0);
  await expect(versionRegion(page).getByTestId("match-unmeasured")).toContainText("v1 has no loudness measurement");
  await untilAudioHolds(page, 2);
  await play(page);
  await expect.poll(() => nodeGainDb(page)).toBeCloseTo(0, 1); // routed for the meter, not matched
});

test("a context the browser suspends mid-track is resumed while playing, and left alone while paused", async ({ page }) => {
  await trackWith(page, [
    { name: "a.wav", dbfs: -10 },
    { name: "b.wav", dbfs: -2 },
  ]);
  await expect(matchReadout(page)).toContainText("dB");
  await play(page);
  await expect.poll(() => nodeGainDb(page)).not.toBeNull();
  const ctxState = () => page.locator("audio").evaluate((a: MatchedAudio) => a.__mixdownGain!.context.state);
  const suspend = () => page.locator("audio").evaluate((a: MatchedAudio) => (a.__mixdownGain!.context as AudioContext).suspend());

  // As iOS does on an interruption: suspended while the track plays. A routed track is only audible through the context.
  await suspend();
  await expect.poll(ctxState).toBe("running");
  expect(await outputRms(page)).toBeGreaterThan(0.01);

  // Paused: nothing to keep audible, so it isn't resumed.
  await page.locator("audio").evaluate((a: HTMLAudioElement) => a.pause());
  await suspend();
  await page.waitForTimeout(300); // proves it was NOT resumed: only time can show it
  expect(await ctxState()).toBe("suspended");
});

test("while the page is hidden (a locked phone), a suspended context is resumed once, not over and over", async ({ page }) => {
  await trackWith(page, [
    { name: "a.wav", dbfs: -10 },
    { name: "b.wav", dbfs: -2 },
  ]);
  await expect(matchReadout(page)).toContainText("dB");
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
  await page.waitForTimeout(300); // proves it was NOT resumed: only time can show it
  expect(await ctxState()).toBe("suspended"); // second: left alone until the page is visible
  await setVisibility("visible");
  await expect.poll(ctxState).toBe("running"); // visible again: resumed
  // A new hidden period (the phone locked again) gets its one resume again.
  await setVisibility("hidden");
  await suspend();
  await expect.poll(ctxState).toBe("running");
});
