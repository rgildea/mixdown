import { expect, test, type Page } from "@playwright/test";
import { choose, play, trackWith, versionRegion } from "./loudness-helpers";

// The live meter (#191, ADR 0010): it reads what this browser plays, as the file has it (before the match gain), through
// an AudioWorklet on the player's Web Audio graph, which is now built on every track. The maths' edge cases are unit
// tests (unit/meter-rules.spec.ts); this proves the tap hears the real audio, and what the readouts do around it.

const meter = (page: Page) => versionRegion(page).getByTestId("live-meter");
/** A readout's number (desktop's: the phone's copy is hidden), or NaN for "—". */
const readout = (page: Page, part: "peak" | "short" | "momentary") =>
  meter(page)
    .locator(`[data-readout="${part}"]:visible`)
    .textContent()
    .then((t) => Number((t ?? "").replace("−", "-").replace("—", "NaN")));

test("one version: the meter reads the playing sine's true peak and loudness, and rests at a dash before play", async ({ page }) => {
  await trackWith(page, [{ name: "only.wav", dbfs: -6 }]);
  for (const part of ["peak", "short", "momentary"] as const) await expect(meter(page).locator(`[data-readout="${part}"]:visible`)).toHaveText("—");
  const widths = () => Promise.all([versionRegion(page).getByTestId("waveform").boundingBox(), meter(page).boundingBox()]).then((b) => b.map((x) => x?.width));
  const before = await widths();
  await play(page);
  // A stereo 1 kHz sine: its true peak is its sample peak (±0.1) and it reads about its level in LUFS (BS.1770).
  await expect.poll(() => readout(page, "peak"), { timeout: 10_000 }).toBeCloseTo(-6, 0);
  await expect.poll(() => readout(page, "momentary")).toBeCloseTo(-6, 0);
  await expect.poll(() => readout(page, "short"), { timeout: 10_000 }).toBeCloseTo(-6, 0);
  // Numbers arriving don't move anything: the waveform and the meter keep their widths (#510).
  expect(await widths()).toEqual(before);
  // The bars move: the left bar's length is on the scale (−6 is three quarters up the desktop meter).
  await expect.poll(() => meter(page).evaluate((m) => Number(getComputedStyle(m).getPropertyValue("--meter-l-d")))).toBeCloseTo(0.75, 1);

  // Paused: dimmed, the last values stay.
  await page.locator("audio").evaluate((a: HTMLAudioElement) => a.pause());
  await expect(meter(page)).toHaveAttribute("data-paused", "");
  expect(await readout(page, "momentary")).toBeCloseTo(-6, 0);
  // A seek starts over.
  await page.locator("audio").evaluate((a: HTMLAudioElement) => (a.currentTime = 1));
  await expect(meter(page).locator('[data-readout="momentary"]:visible')).toHaveText("—");
});

test("with loudness matching on, the meter reads the file, not the matched level", async ({ page }) => {
  await trackWith(page, [
    { name: "quiet.wav", dbfs: -10 },
    { name: "loud.wav", dbfs: -2 },
  ]);
  // v1 plays about 8 dB louder to match v2 (loudness-match.spec.ts); the meter still says −10.
  await choose(page, 1);
  // Wait for the switch to finish (the readout shows v1's own gain, about +8 dB) before playing: play() during a switch
  // lands on v2's outgoing element, and the switched-in v1 then stays paused (#521).
  await expect(page.getByTestId("match-readout")).toContainText(/\+[5-9]\.\d dB/);
  await play(page);
  await expect.poll(() => readout(page, "peak"), { timeout: 10_000 }).toBeCloseTo(-10, 0);
  // Switching versions follows the audible one.
  await choose(page, 2);
  await expect.poll(() => readout(page, "peak"), { timeout: 15_000 }).toBeCloseTo(-2, 0);
});
