// #609 mockup seed. Copy into apps/web/e2e/, run alone (npx playwright test e2e/seed609.spec.ts --project chromium
// --workers 1 --trace off) against npm run dev, then delete the copy. Audio: three 150 s MP3s made with ffmpeg aevalsrc
// in /tmp/s609/audio/. Makes a three-track project (Northside Studio, R.G.), shared Listen only, and two comments.
import { expect, test, type Page } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { signIn } from "./mailpit";
import { DEV } from "./users";
import { newProject, TRACK_URL } from "./projects";
import { closeShare, createLinkIn, openShare } from "./share";

const A = "/tmp/s609/audio/";
const mp3 = (f: string, name: string) => ({ name, mimeType: "audio/mpeg", buffer: readFileSync(A + f) });

async function addTrack(page: Page, projectPath: string, title: string, file: string, name: string) {
  await page.goto(`${projectPath}/tracks/new`);
  await page.getByLabel("Mix file").setInputFiles(mp3(file, name));
  await page.waitForTimeout(500);
  await page.getByLabel("Track title").fill(title);
  await page.getByRole("button", { name: /Add track and upload/ }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 60_000 });
  await expect(page.getByText(/Uploading/)).toHaveCount(0, { timeout: 90_000 });
  return page.url();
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
  const t1 = await addTrack(page, album, "Low Tide", "a.mp3", "low_tide_mix3.mp3");
  const t2 = await addTrack(page, album, "Paper Lanterns", "b.mp3", "paper_lanterns_mix2.mp3");
  const t3 = await addTrack(page, album, "Glasshouse", "c.mp3", "glasshouse_mix1.mp3");
  await page.goto(album);
  const d = await openShare(page);
  await createLinkIn(d);
  const field = d.getByLabel("Share link");
  await expect(field).toBeVisible({ timeout: 20_000 });
  const link = new URL(await field.inputValue()).pathname;
  await closeShare(page);
  writeFileSync("/tmp/s609/paths.json", JSON.stringify({ album, t1, t2, t3, link }));
  writeFileSync("/tmp/s609/state.json", JSON.stringify(await page.context().storageState()));
});
