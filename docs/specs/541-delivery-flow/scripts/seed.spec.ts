// #541 flow review seed. Copy into apps/web/e2e/, run alone (npx playwright test e2e/seed.spec.ts --project chromium --workers 1) against npm run dev, then delete the copy. Audio: five 4-minute MP3s from ffmpeg aevalsrc in /tmp/claude-0/audit/audio/.
import { expect, test, type Page } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { signIn } from "./mailpit";
import { DEV } from "./users";
import { newProject, TRACK_URL, trackIdOf, uploadNextVersion } from "./projects";
import { openShare, closeShare } from "./share";

const A = "/tmp/claude-0/audit/audio/";
const O = "/tmp/s541/";
const mp3 = (f: string, name: string) => ({ name, mimeType: "audio/mpeg", buffer: readFileSync(A + f) });

async function addTrack(page: Page, projectPath: string, title: string, file: string, name: string) {
  await page.goto(`${projectPath}/tracks/new`);
  await page.getByLabel("Mix file").setInputFiles(mp3(file, name));
  await page.waitForTimeout(500);
  await page.getByLabel("Track title").fill(title);
  await page.getByRole("button", { name: /Add track and upload/ }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 60_000 });
  await expect(page.getByText(/Uploading/)).toHaveCount(0, { timeout: 90_000 });
  return trackIdOf(page.url());
}
async function newVersion(page: Page, projectPath: string, n: number, title: string, file: string, name: string, album = true) {
  await page.goto(projectPath);
  await uploadNextVersion(page, n, mp3(file, name), album ? title : undefined);
  await page.waitForTimeout(800);
  await expect(page.getByText(/Uploading/)).toHaveCount(0, { timeout: 90_000 });
  await page.waitForTimeout(1500);
}
async function share(page: Page, path: string, paid: boolean) {
  await page.goto(path);
  const panel = await openShare(page);
  await panel.getByRole("group", { name: "Get paid before files go out?" }).getByRole("button", { name: paid ? "Yes" : "No" }).click();
  await panel.getByRole("button", { name: "Create share link" }).click();
  const field = panel.getByLabel("Share link");
  await expect(field).toHaveValue(/\/s\//);
  const p = new URL(await field.inputValue()).pathname;
  await closeShare(page);
  return p;
}
async function review(c: Page, link: string, picks: [string, string][], note?: string) {
  await c.goto(link);
  const listen = c.getByRole("button", { name: "Listen" });
  if (await listen.isVisible().catch(() => false)) await listen.click();
  await c.waitForTimeout(1500);
  const sheet = c.getByRole("table", { name: "Tracks" });
  for (const [title, verdict] of picks) {
    const scope = (await sheet.count()) ? sheet.getByRole("row", { name: title, exact: true }) : c;
    await scope.getByRole("group", { name: `Your review of ${title}` }).getByRole("button", { name: verdict, exact: true }).click();
  }
  const card = c.getByRole("region", { name: "Your review" });
  if (note) await card.getByLabel(/Note to the studio/).fill(note);
  await card.getByRole("button", { name: "Submit review" }).click();
  const dialog = c.getByRole("dialog", { name: "Submit your review?" });
  await expect(dialog).toBeVisible();
  const nm = dialog.getByLabel("Your name");
  if (await nm.count()) await nm.fill("J.M.");
  await dialog.getByRole("button", { name: "Submit review" }).click();
  await c.waitForTimeout(2500);
}

test("seed", async ({ page, browser }) => {
  test.setTimeout(1_200_000);
  await signIn(page, DEV);
  await page.goto("/profile");
  await page.getByRole("region", { name: "Name" }).getByLabel("Display name").fill("R.G.");
  await page.getByRole("region", { name: "Name" }).getByRole("button", { name: "Save" }).click();
  await page.getByRole("region", { name: "Studio" }).getByLabel("Studio name").fill("Northside Studio");
  await page.getByRole("region", { name: "Studio" }).getByRole("button", { name: "Save" }).click();
  await page.waitForTimeout(800);

  // The album, Listen only, Free: approved except Coda.
  const album = await newProject(page, "Paper Lanterns", { artist: "The Hollow Pines", client: "J.M." });
  await addTrack(page, album, "Low Tide", "low-tide.mp3", "low_tide_mix1.mp3");
  await addTrack(page, album, "Paper Lanterns", "lanterns.mp3", "paper_lanterns_mix1.mp3");
  await addTrack(page, album, "Glasshouse", "glasshouse.mp3", "glasshouse_mix1.mp3");
  await addTrack(page, album, "Northbound", "northbound.mp3", "northbound_mix1.mp3");
  await addTrack(page, album, "Coda", "slow-burn.mp3", "coda_rough.mp3");
  await newVersion(page, album, 2, "Low Tide", "low-tide.mp3", "low_tide_mix2.mp3");

  // The single, Preview + Require payment.
  const single = await newProject(page, "Slow Burn", { artist: "Marlow Reed", client: "M.R." });
  await addTrack(page, single, "Slow Burn", "slow-burn.mp3", "slow_burn_mix1.mp3");

  const shares = { album: await share(page, album, false), single: await share(page, single, true) };
  writeFileSync(O + "paths.json", JSON.stringify({ album, single, shares }));
  writeFileSync(O + "state.json", JSON.stringify(await page.context().storageState()));

  // Client before reviewing: fresh contexts saved for the "before release" shots.
  const ctx = await browser.newContext();
  const c = await ctx.newPage();
  await review(c, shares.album, [["Low Tide", "Approve"], ["Paper Lanterns", "Approve"], ["Glasshouse", "Approve"], ["Northbound", "Approve"], ["Coda", "Request changes"]],
    "All there apart from Coda, which still feels like a rough.");
  writeFileSync(O + "client-state.json", JSON.stringify(await ctx.storageState()));
  const ctx2 = await browser.newContext();
  const c2 = await ctx2.newPage();
  await review(c2, shares.single, [["Slow Burn", "Approve"]]);
  writeFileSync(O + "client2-state.json", JSON.stringify(await ctx2.storageState()));
});
