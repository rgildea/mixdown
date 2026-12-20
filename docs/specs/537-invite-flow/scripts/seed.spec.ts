// #537 replies mockups seed. Copy into apps/web/e2e/seed537.spec.ts, run alone (npx playwright test e2e/seed537.spec.ts
// --project chromium --workers 1) against npm run dev, then delete the copy. Audio: a 150 s MP3 from ffmpeg aevalsrc
// in /tmp/s537/audio/a.mp3. Makes the studio (Northside Studio, R.G.), a one-track project "Low Tide" shared Listen
// only; the comments are inserted by mock.mts (SQL, local only).
import { expect, test } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { signIn } from "./mailpit";
import { DEV } from "./users";
import { addTrack, newProject } from "./projects";
import { closeShare, createLinkIn, openShare } from "./share";

test("seed", async ({ page }) => {
  test.setTimeout(300_000);
  await signIn(page, DEV);
  await page.goto("/profile");
  await page.getByLabel("Display name").fill("R.G.");
  await page.getByLabel("Studio name").fill("Northside Studio");
  await page.getByRole("button", { name: "Save" }).click();
  await page.waitForTimeout(1000);
  const project = await newProject(page, "Paper Lanterns", { artist: "The Hollow Pines", client: "J.M." });
  const track = await addTrack(page, "Low Tide", { name: "low_tide_mix3.mp3", mimeType: "audio/mpeg", buffer: readFileSync("/tmp/s537/audio/a.mp3") }, { timeout: 90_000 });
  await page.goto(project);
  const d = await openShare(page);
  await createLinkIn(d);
  await expect(d.getByLabel("Share link")).toBeVisible({ timeout: 20_000 });
  const link = new URL(await d.getByLabel("Share link").inputValue()).pathname;
  await closeShare(page);
  writeFileSync("/tmp/s537/paths.json", JSON.stringify({ project, track, link }));
  writeFileSync("/tmp/s537/state.json", JSON.stringify(await page.context().storageState()));
});
