import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { closeSync, createReadStream, ftruncateSync, mkdirSync, openSync, writeSync } from "node:fs";
import path from "node:path";
import { signIn } from "./mailpit";
import { wavHeader } from "./share";
import { adminVersionSha256, adminVersionWaveform } from "./tamper";
import { DEV } from "./users";
import { openAddTrack, openAddTracks, trackIdOf } from "./projects";

// The main-thread budget below is a timing measurement, so it runs alone in the "serial" project
// (playwright.config.ts), away from other workers' browsers (#163). Runner noise remains; see the budget (#173).

test("a 300 MB WAV is scanned and hashed (#170) without freezing the tab", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  mkdirSync(testInfo.outputDir, { recursive: true });
  // 24-bit stereo 48 kHz, ~18 min. Sparse file: header, then zeros (the scan still reads every byte).
  const dataBytes = Math.floor((300 * 1024 * 1024 - 44) / 6) * 6;
  const big = path.join(testInfo.outputDir, "long mix.wav");
  const fd = openSync(big, "w");
  writeSync(fd, wavHeader(dataBytes, 2, 48000, 24));
  ftruncateSync(fd, 44 + dataBytes);
  closeSync(fd);

  await signIn(page, DEV);
  await openAddTrack(page);
  // Heartbeat: the longest gap between timer ticks while the scan and upload run.
  await page.evaluate(() => {
    const w = window as unknown as { maxGap: number };
    w.maxGap = 0;
    let last = performance.now();
    setInterval(() => {
      const now = performance.now();
      w.maxGap = Math.max(w.maxGap, now - last);
      last = now;
    }, 20);
  });
  const dialog = await openAddTracks(page, big);
  await dialog.getByLabel(/^Title of track /).fill(`Long ${Date.now()}`);
  await dialog.getByRole("button", { name: "Add 1 track" }).click();
  await expect(page.getByText("Finishing…").or(page.getByLabel("Upload progress"))).toBeVisible({ timeout: 30_000 });
  // Sampled until the new track's player is in (the heartbeat keeps going: the page only refreshes).
  let maxGap = 0;
  await expect
    .poll(
      async () => {
        maxGap = (await page.evaluate(() => (window as unknown as { maxGap?: number }).maxGap).catch(() => undefined)) ?? maxGap;
        return page.getByRole("region", { name: "Mix" }).getByTestId("playback-tag").isVisible();
      },
      { timeout: 200_000, intervals: [250] },
    )
    .toBe(true);
  console.log(`longest main-thread gap during the 300 MB upload: ${Math.round(maxGap)} ms`);
  // What this catches: a scan that reads the file in one piece blocks the tab for the whole scan (1.4 s on a fast
  // machine, more in CI). 2 MB chunks normally pause 35-85 ms, but on CI runners chunks that overlap the 300 MB upload
  // stretch to 200-330 ms (#173: every long task fell while the upload ran, none after it), so the budget sits between.
  // The slice size itself (a mid-sized regression this budget would miss) is pinned in unit/scan-audio.spec.ts.
  expect(maxGap).toBeLessThan(750);

  const trackId = trackIdOf(page.url());
  const stored = await adminVersionWaveform(trackId);
  expect(stored.duration_ms).toBe(Math.round((dataBytes / 6 / 48000) * 1000));
  expect(stored.peaks).toHaveLength(2000);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(big)) hash.update(chunk as Buffer);
  expect(await adminVersionSha256(trackId)).toEqual([{ version_number: 1, sha256: hash.digest("hex") }]);
  await expect(page.getByTestId("waveform")).toHaveAttribute("data-ready", "true");
});
