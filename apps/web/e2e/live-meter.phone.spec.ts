import { expect, test } from "@playwright/test";
import { play, trackWith, versionRegion } from "./loudness-helpers";

// The live meter on a phone (#191, #526): the same horizontal bars and readout row as on desktop. Its readings are
// proved in live-meter.spec.ts; this proves that values arriving don't move the waveform or the meter on a narrow
// screen, where the readouts wrap (#510).

test("numbers arriving don't change the waveform's or the meter's size", async ({ page }) => {
  await trackWith(page, [{ name: "only.wav", dbfs: -6 }]);
  const meter = versionRegion(page).getByTestId("live-meter");
  await expect(meter.locator('[data-readout="peak"]')).toHaveText("—");
  const boxes = () =>
    Promise.all([versionRegion(page).getByTestId("waveform").boundingBox(), meter.boundingBox()]).then((b) => b.map((x) => [x?.width, x?.height]));
  const before = await boxes();
  await play(page);
  await expect(meter.locator('[data-readout="momentary"]')).not.toHaveText("—", { timeout: 10_000 });
  expect(await boxes()).toEqual(before);
});
