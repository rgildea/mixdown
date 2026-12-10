// #539 flow review seed. Copy into apps/web/e2e/, run alone (npx playwright test e2e/seed539.spec.ts --project chromium
// --workers 1) against npm run dev, then delete the copy. Audio: three 150 s MP3s from ffmpeg aevalsrc in /tmp/s539/audio/.
// Makes the studio (Northside Studio, R.G.), a three-track project shared Listen only with a message, Low Tide at v2, and
// a one-track project (a single) shared the same way. One set per variant: V=desktop-dark|desktop-light|phone-dark|phone-light.
import { expect, test, type Page } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { signIn } from "./mailpit";
import { DEV } from "./users";
import { newProject, TRACK_URL, uploadNextVersion } from "./projects";
import { closeShare, createLinkIn, openShare } from "./share";

const A = "/tmp/s539/audio/";
const O = "/tmp/s539/";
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

async function share(page: Page, path: string, message: string) {
  await page.goto(path);
  const d = await openShare(page);
  await createLinkIn(d);
  const field = d.getByLabel("Share link");
  await expect(field).toBeVisible({ timeout: 20_000 });
  const link = new URL(await field.inputValue()).pathname;
  await d.getByLabel(/Message to your client/).fill(message);
  await d.getByRole("button", { name: "Save message" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible({ timeout: 10_000 });
  await closeShare(page);
  return link;
}

const V = process.env.V ?? "desktop-dark";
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
  await addTrack(page, album, "Low Tide", "a.mp3", "low_tide_mix3.mp3");
  await addTrack(page, album, "Paper Lanterns", "b.mp3", "paper_lanterns_mix2.mp3");
  await addTrack(page, album, "Glasshouse", "c.mp3", "glasshouse_mix1.mp3");
  await page.goto(album);
  await uploadNextVersion(page, 2, mp3("b.mp3", "low_tide_mix4.mp3"), "Low Tide");
  await expect(page.getByText(/Uploading/)).toHaveCount(0, { timeout: 90_000 });
  await page.waitForTimeout(3000);
  const link = await share(page, album, "Hi J.M., Low Tide has the louder vocal you asked for (v2). One review for the band, please, by Friday.");

  const single = await newProject(page, "Northern Line", { artist: "Ada Vale", client: "A.V." });
  await addTrack(page, single, "Northern Line", "c.mp3", "northern_line_master.mp3");
  const singleLink = await share(page, single, "Final master candidate. Approve if it's good to go.");

  writeFileSync(O + `paths-${V}.json`, JSON.stringify({ album, link, single, singleLink }));
  writeFileSync(O + "state.json", JSON.stringify(await page.context().storageState()));
});
