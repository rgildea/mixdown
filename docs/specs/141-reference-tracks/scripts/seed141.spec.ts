// #141 mockup seed. Copy into apps/web/e2e/, run alone (npx playwright test e2e/seed141.spec.ts --project chromium
// --workers 1 --trace off) against npm run dev, then delete the copy. Audio: synthetic MP3s made with ffmpeg in
// /tmp/s141/audio/ (make-audio.sh). One track with three versions: v1 is a loud, mastered-sounding file that the
// mockups relabel as a reference (the waveform and loudness of "another song"); v2 and v3 are mixes.
import { expect, test, type Page } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { signIn } from "./mailpit";
import { DEV } from "./users";
import { newProject, TRACK_URL, uploadNextVersion } from "./projects";
import { closeShare, createLinkIn, openShare } from "./share";

const A = "/tmp/s141/audio/";
const mp3 = (f: string, name: string) => ({ name, mimeType: "audio/mpeg", buffer: readFileSync(A + f) });

async function waitUploads(page: Page) {
  await expect(page.getByText(/Uploading/)).toHaveCount(0, { timeout: 120_000 });
  await page.waitForTimeout(1500);
}

test("seed", async ({ page }) => {
  test.setTimeout(900_000);
  await signIn(page, DEV);
  await page.goto("/profile");
  await page.getByRole("region", { name: "Name" }).getByLabel("Display name").fill("R.G.");
  await page.getByRole("region", { name: "Name" }).getByRole("button", { name: "Save" }).click();
  await page.getByRole("region", { name: "Studio" }).getByLabel("Studio name").fill("Northside Studio");
  await page.getByRole("region", { name: "Studio" }).getByRole("button", { name: "Save" }).click();
  await page.waitForTimeout(800);

  const album = await newProject(page, "Paper Lanterns", { artist: "The Hollow Pines", client: "J.M." });
  await page.goto(`${album}/tracks/new`);
  await page.getByLabel("Mix file").setInputFiles(mp3("ref.mp3", "standin.mp3"));
  await page.waitForTimeout(500);
  await page.getByLabel("Track title").fill("Paper Lanterns");
  await page.getByRole("button", { name: /Add track and upload/ }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 60_000 });
  await waitUploads(page);
  const t1 = page.url();
  await uploadNextVersion(page, 2, mp3("mix1.mp3", "paper_lanterns_rough.mp3"));
  await waitUploads(page);
  await uploadNextVersion(page, 3, mp3("mix2.mp3", "paper_lanterns_mix2.mp3"));
  await waitUploads(page);
  await page.goto(album);
  const d = await openShare(page);
  await createLinkIn(d);
  const field = d.getByLabel("Share link");
  await expect(field).toBeVisible({ timeout: 20_000 });
  const link = new URL(await field.inputValue()).pathname;
  await closeShare(page);
  writeFileSync("/tmp/s141/paths.json", JSON.stringify({ album, t1, link }));
  writeFileSync("/tmp/s141/state.json", JSON.stringify(await page.context().storageState()));
});
