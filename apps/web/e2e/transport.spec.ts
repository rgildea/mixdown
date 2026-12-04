import { expect, test, type Page } from "@playwright/test";
import { matchSwitch, outputRms, play, trackWith } from "./loudness-helpers";
import type { MatchedAudio } from "../src/components/use-loudness-match";

// Our own transport (#105 B, the transport row of #226) replaced the browser's audio bar: Play / Pause, the time,
// volume, and the waveform as the keyboard's seek slider. The phone layout is in listen.phone.spec.ts.

const audio = (page: Page) => page.locator("audio");
/** `volume` is the level heard: the fade node's once the element plays through Web Audio (every track since #191), else the element's. */
const state = (page: Page) =>
  audio(page).evaluate((a: MatchedAudio) => ({ paused: a.paused, t: a.currentTime, volume: a.__mixdownFade?.gain.value ?? a.volume }));
const playButton = (page: Page) => page.getByTestId("play-pause");
const seek = (page: Page) => page.getByRole("slider", { name: "Seek" });
const volume = (page: Page) => page.getByRole("slider", { name: "Volume" });

test("Play / Pause, the time, and the waveform as a keyboard seek slider", async ({ page }) => {
  await trackWith(page, [{ name: "only.wav", dbfs: -6 }]);
  await expect(page.getByTestId("waveform")).toHaveAttribute("data-ready", "true");
  expect(await audio(page).evaluate((a: HTMLAudioElement) => a.controls)).toBe(false); // no browser bar
  await expect(page.getByRole("button", { name: "Previous track" })).toHaveCount(0); // a single

  await expect(playButton(page)).toHaveAccessibleName("Play v1, only");
  await playButton(page).click();
  await expect.poll(async () => (await state(page)).paused).toBe(false);
  await expect(playButton(page)).toHaveAccessibleName("Pause v1, only");
  await playButton(page).click();
  await expect.poll(async () => (await state(page)).paused).toBe(true);
  await expect(playButton(page)).toHaveAccessibleName("Play v1, only");

  // The well is the seek slider: arrows move 5 s, Home goes to the start, Space plays.
  await seek(page).focus();
  await audio(page).evaluate((a: HTMLAudioElement) => (a.currentTime = 0));
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await state(page)).t).toBeCloseTo(5, 1);
  await expect(seek(page)).toHaveAttribute("aria-valuetext", "0:05 of 0:06");
  await expect(page.getByTestId("player-time").filter({ visible: true })).toHaveText("0:05 / 0:06"); // beside Play on desktop
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => (await state(page)).t).toBeCloseTo(0, 1);
  await page.keyboard.press("End");
  await expect.poll(async () => (await state(page)).t).toBeGreaterThan(5.9);
  await page.keyboard.press("Home");
  await expect.poll(async () => (await state(page)).t).toBe(0);
  await page.keyboard.press(" ");
  await expect.poll(async () => (await state(page)).paused).toBe(false);
  await page.keyboard.press(" ");
  await expect.poll(async () => (await state(page)).paused).toBe(true);
});

test("volume: the slider and Mute set the level, remembered after a reload", async ({ page }) => {
  await trackWith(page, [{ name: "only.wav", dbfs: -6 }]);
  await expect(volume(page)).toHaveValue("1");
  await volume(page).fill("0.5");
  await expect.poll(async () => (await state(page)).volume).toBeCloseTo(0.5, 2); // the fade node's once routed, else the element's
  await page.getByRole("button", { name: "Mute" }).click();
  await expect.poll(async () => (await state(page)).volume).toBe(0);
  await page.getByRole("button", { name: "Unmute" }).click();
  await expect.poll(async () => (await state(page)).volume).toBeCloseTo(0.5, 2);
  await page.reload();
  await expect(volume(page)).toHaveValue("0.5");
  await expect.poll(async () => (await state(page)).volume).toBeCloseTo(0.5, 2);
  await volume(page).fill("1"); // leave this worker's browser storage as it was
});

test("volume through loudness matching's Web Audio: half the slider, half the output", async ({ page }) => {
  await trackWith(page, [{ name: "quiet.wav", dbfs: -10 }, { name: "loud.wav", dbfs: -2 }]);
  await expect(matchSwitch(page)).toHaveAttribute("aria-checked", "true");
  await playButton(page).click(); // a press in the player: the gesture that starts Web Audio
  await play(page);
  const full = await outputRms(page);
  expect(full).toBeGreaterThan(0.01);
  await volume(page).fill("0.5");
  await expect.poll(async () => (await outputRms(page)) / full).toBeCloseTo(0.5, 1);
  expect(await audio(page).evaluate((a: HTMLAudioElement) => a.volume)).toBe(1); // the element stays at 1: the fade node carries the volume
  await volume(page).fill("1");
});
