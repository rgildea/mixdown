import { expect, test } from "@playwright/test";
import { matchReadout, matchSwitch, nodeGainDb, trackWith } from "./loudness-helpers";

// Loudness matching (#91) when an AudioContext won't run yet, as on Safari when Play isn't counted as a gesture, or
// on iOS after an interruption: the element must never be routed into a context that isn't running (that plays
// silence). Headless Chrome lets every context run, so the test holds contexts suspended until it lets them go.
test("playback while the context can't run stays at real level instead of going silent; it's routed once the context runs", async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __audioAllowed: boolean; AudioContext: typeof AudioContext };
    w.__audioAllowed = false;
    const Real = w.AudioContext;
    w.AudioContext = class extends Real {
      get state() {
        return w.__audioAllowed ? super.state : "suspended";
      }
      resume() {
        return w.__audioAllowed ? super.resume() : new Promise<void>(() => {});
      }
    };
  });
  await trackWith(page, [
    { name: "a.wav", dbfs: -10 },
    { name: "b.wav", dbfs: -2 },
  ]);
  await expect(matchSwitch(page)).toBeVisible();
  await page.locator("audio").evaluate((a: HTMLAudioElement) => a.play());
  await expect.poll(() => page.locator("audio").evaluate((a: HTMLAudioElement) => !a.paused && a.currentTime > 0.2)).toBe(true);
  expect(await nodeGainDb(page)).toBeNull(); // still the plain element, at its real level
  await expect(matchReadout(page)).toContainText("real level"); // and the readout says so, not a gain it isn't applying

  // The browser now allows audio. A press outside the player still doesn't route it (only the player's own gestures
  // count, so typing a comment doesn't start iOS's audio session); a press in the player does.
  await page.evaluate(() => ((window as unknown as { __audioAllowed: boolean }).__audioAllowed = true));
  await page.getByLabel("Comment", { exact: true }).click();
  await page.keyboard.type("x");
  await page.waitForTimeout(300); // proves the press did NOT route the audio: only time can show it
  expect(await nodeGainDb(page)).toBeNull();
  await page.getByTestId("waveform").click();
  await expect.poll(() => nodeGainDb(page)).not.toBeNull();
  await expect(matchReadout(page)).toContainText(/\d+\.\d dB/);
});
