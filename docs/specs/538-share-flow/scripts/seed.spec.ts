// #538 flow review seed. Copy into apps/web/e2e/, run alone (npx playwright test e2e/seed.spec.ts --project chromium --workers 1) against npm run dev, then delete the copy. Audio: three MP3s from ffmpeg aevalsrc in /tmp/s538/audio/.
import { expect, test, type Page } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { signIn } from "./mailpit";
import { DEV, DEV2 } from "./users";
import { newProject, TRACK_URL } from "./projects";

const A = "/tmp/s538/audio/";
const O = "/tmp/s538/";
const mp3 = (f: string, name: string) => ({ name, mimeType: "audio/mpeg", buffer: readFileSync(A + f) });

async function addTrack(page: Page, projectPath: string, title: string, file: string, name: string) {
  await page.goto(`${projectPath}/tracks/new`);
  await page.getByLabel("Mix file").setInputFiles(mp3(file, name));
  await page.waitForTimeout(500);
  await page.getByLabel("Track title").fill(title);
  await page.getByRole("button", { name: /Add track and upload/ }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 60_000 });
  await expect(page.getByText(/Uploading/)).toHaveCount(0, { timeout: 90_000 });
}

test("seed", async ({ page, browser }) => {
  test.setTimeout(900_000);
  await signIn(page, DEV);
  await page.goto("/profile");
  await page.getByRole("region", { name: "Name" }).getByLabel("Display name").fill("R.G.");
  await page.getByRole("region", { name: "Name" }).getByRole("button", { name: "Save" }).click();
  await page.getByRole("region", { name: "Studio" }).getByLabel("Studio name").fill("Northside Studio");
  await page.getByRole("region", { name: "Studio" }).getByRole("button", { name: "Save" }).click();
  await page.waitForTimeout(800);

  const album = await newProject(page, "Paper Lanterns", { artist: "The Hollow Pines", client: "J.M." });
  await addTrack(page, album, "Low Tide", "a.mp3", "low_tide_mix3.mp3");
  await addTrack(page, album, "Paper Lanterns", "b.mp3", "paper_lanterns_mix2.mp3");
  await addTrack(page, album, "Glasshouse", "c.mp3", "glasshouse_mix1.mp3");
  writeFileSync(O + "paths.json", JSON.stringify({ album }));
  writeFileSync(O + "state.json", JSON.stringify(await page.context().storageState()));

  const ctx2 = await browser.newContext();
  const p2 = await ctx2.newPage();
  await signIn(p2, DEV2);
  writeFileSync(O + "dev2-state.json", JSON.stringify(await ctx2.storageState()));
});
