import { expect, test } from "@playwright/test";
import { closeSync, ftruncateSync, mkdirSync, openSync, writeSync } from "node:fs";
import path from "node:path";
import { signIn } from "./mailpit";
import { wavHeader } from "./share";
import { adminMixWaveform } from "./tamper";
import { DEV } from "./users";

// The main-thread budget below is a timing measurement, so it runs alone in the "serial" project
// (playwright.config.ts): sharing the runner's CPUs with other workers' browsers made the longest gap
// exceed 250 ms in CI (#163), which says nothing about the app.
const SONG_URL = /\/songs\/([0-9a-f-]{36})$/;

test("a 300 MB WAV is scanned without freezing the tab", async ({ page }, testInfo) => {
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
  await page.goto("/songs/new");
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
  await page.getByLabel("Title").fill(`Long ${Date.now()}`);
  await page.getByLabel("Mix").setInputFiles(big);
  await page.getByRole("button", { name: "Create song and upload" }).click();
  await expect(page.getByText("Finishing…").or(page.getByLabel("Upload progress"))).toBeVisible({ timeout: 30_000 });
  // Sample just before the app navigates away (the heartbeat dies with the page).
  let maxGap = 0;
  await expect
    .poll(
      async () => {
        maxGap = (await page.evaluate(() => (window as unknown as { maxGap?: number }).maxGap).catch(() => undefined)) ?? maxGap;
        return SONG_URL.test(page.url());
      },
      { timeout: 200_000, intervals: [250] },
    )
    .toBe(true);
  console.log(`longest main-thread gap during the 300 MB upload: ${Math.round(maxGap)} ms`);
  expect(maxGap).toBeLessThan(250);

  const songId = SONG_URL.exec(page.url())![1];
  const stored = await adminMixWaveform(songId);
  expect(stored.duration_ms).toBe(Math.round((dataBytes / 6 / 48000) * 1000));
  expect(stored.peaks).toHaveLength(2000);
  await expect(page.getByTestId("waveform")).toHaveAttribute("data-ready", "true");
});
