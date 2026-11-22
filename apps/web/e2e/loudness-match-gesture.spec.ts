import { expect, test } from "@playwright/test";
import { matchSwitch, nodeGainDb, songWith } from "./loudness-helpers";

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
  await songWith(page, [
    { name: "a.wav", dbfs: -10 },
    { name: "b.wav", dbfs: -2 },
  ]);
  await expect(matchSwitch(page)).toBeVisible();
  await page.locator("audio").evaluate((a: HTMLAudioElement) => a.play());
  await expect.poll(() => page.locator("audio").evaluate((a: HTMLAudioElement) => !a.paused && a.currentTime > 0.2)).toBe(true);
  expect(await nodeGainDb(page)).toBeNull(); // still the plain element, at its real level

  // The browser now allows audio: the next gesture resumes the context and the element is routed through the gain.
  await page.evaluate(() => ((window as unknown as { __audioAllowed: boolean }).__audioAllowed = true));
  await page.getByRole("heading", { level: 1 }).click();
  await expect.poll(() => nodeGainDb(page)).not.toBeNull();
});
