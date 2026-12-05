// Sprint 12 mockup pass (#528): the data the mockups are drawn on. Not app code, not a test: run by hand.
// Audio: five 4-minute MP3s made with ffmpeg's aevalsrc in /tmp/claude-0/audit/audio/ (as the design audit #398 did).
// Copy this file into apps/web/e2e/, run it alone (`npx playwright test e2e/seed.spec.ts --project chromium
// --workers 1`) against `npm run dev`, then delete the copy. It writes session states and paths to /tmp/claude-0/audit/.
import { expect, test, type Page } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { signIn } from "./mailpit";
import { DEV } from "./users";
import { newProject, TRACK_URL, trackIdOf, uploadNextVersion } from "./projects";
import { openShare, closeShare } from "./share";

const A = "/tmp/claude-0/audit/audio/";
const mp3 = (f: string, name: string) => ({ name, mimeType: "audio/mpeg", buffer: readFileSync(A + f) });

async function addTrack(page: Page, projectPath: string, title: string, file: string, name: string) {
  await page.goto(`${projectPath}/tracks/new`);
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Mix").setInputFiles(mp3(file, name));
  await page.getByRole("button", { name: "Add track and upload" }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 60_000 });
  return trackIdOf(page.url());
}
async function newVersion(page: Page, projectPath: string, n: number, title: string, file: string, name: string, album = true) {
  await page.goto(projectPath);
  await uploadNextVersion(page, n, mp3(file, name), album ? title : undefined);
  await expect(page.getByText(/Uploading|Uploaded/).first()).toBeVisible({ timeout: 20_000 }).catch(() => {});
  await page.waitForTimeout(500);
  await expect(page.getByText(/Uploading/)).toHaveCount(0, { timeout: 60_000 });
  await page.waitForTimeout(1500);
}
async function comment(page: Page, frac: number, text: string, name?: string) {
  const well = page.getByRole("slider").first();
  const box = (await well.boundingBox())!;
  await page.mouse.click(box.x + box.width * frac, box.y + box.height / 2);
  await page.getByLabel("Comment", { exact: true }).focus();
  const nameField = page.getByLabel("Your name");
  if (name && (await nameField.count())) await nameField.fill(name);
  await page.getByLabel("Comment", { exact: true }).fill(text);
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.getByRole("region", { name: "Comments" })).toContainText(text.slice(0, 20));
}
async function share(page: Page, path: string) {
  await page.goto(path);
  const panel = await openShare(page);
  await panel.getByRole("button", { name: "Create share link" }).click();
  const p = new URL(await panel.getByLabel("Share link").inputValue()).pathname;
  await closeShare(page);
  return p;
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

  // A project never shared (the first-share questions, #427).
  const draft = await newProject(page, "Harbour Lights", { artist: "Ada Vale", client: "A.V." });
  await addTrack(page, draft, "Harbour Lights", "northbound.mp3", "harbour_lights_mix1.mp3");
  await addTrack(page, draft, "Salt", "glasshouse.mp3", "salt_mix1.mp3");

  // The single, shared.
  const single = await newProject(page, "Slow Burn", { artist: "Marlow Reed", client: "M.R." });
  await addTrack(page, single, "Slow Burn", "slow-burn.mp3", "slow_burn_mix1.mp3");
  await newVersion(page, single, 2, "Slow Burn", "slow-burn.mp3", "slow_burn_mix2_vox_up.mp3", false);

  // The album: approved except Coda; Low Tide v3 answers changes asked on v2.
  const album = await newProject(page, "Paper Lanterns", { artist: "The Hollow Pines", client: "J.M." });
  await addTrack(page, album, "Low Tide", "low-tide.mp3", "low_tide_mix1.mp3");
  await addTrack(page, album, "Paper Lanterns", "lanterns.mp3", "paper_lanterns_mix1.mp3");
  await addTrack(page, album, "Glasshouse", "glasshouse.mp3", "glasshouse_mix1.mp3");
  await addTrack(page, album, "Northbound", "northbound.mp3", "northbound_mix1.mp3");
  await addTrack(page, album, "Coda", "slow-burn.mp3", "coda_rough.mp3");
  await newVersion(page, album, 2, "Low Tide", "low-tide.mp3", "low_tide_mix2.mp3");
  await newVersion(page, album, 2, "Paper Lanterns", "lanterns.mp3", "paper_lanterns_mix2_brighter.mp3");

  const shares = { album: await share(page, album), single: await share(page, single) };

  const ctx = await browser.newContext();
  const c = await ctx.newPage();
  await c.goto(shares.album);
  await c.getByRole("button", { name: "Listen" }).click();
  await expect(c.getByRole("table", { name: "Tracks" })).toBeVisible();
  await comment(c, 0.12, "Intro feels a touch long, could we get to the vocal sooner?", "J.M.");
  await comment(c, 0.46, "Love the space on the chorus vocal here.");
  const sheet = c.getByRole("table", { name: "Tracks" });
  const pick = (title: string, verdict: string) =>
    sheet.getByRole("row", { name: title, exact: true }).getByRole("group", { name: `Your review of ${title}` }).getByRole("button", { name: verdict, exact: true });
  await pick("Low Tide", "Approve").click();
  await pick("Paper Lanterns", "Approve").click();
  await pick("Glasshouse", "Approve").click();
  await pick("Northbound", "Approve").click();
  await pick("Coda", "Request changes").click();
  const card = c.getByRole("region", { name: "Your review" });
  await card.getByLabel(/Note to the studio/).fill("All there apart from Coda, which still feels like a rough.");
  await card.getByRole("button", { name: "Submit review" }).click();
  const dialog = c.getByRole("dialog", { name: "Submit your review?" });
  await expect(dialog).toBeVisible();
  const nm = dialog.getByLabel("Your name");
  if (await nm.count()) await nm.fill("J.M.");
  await dialog.getByRole("button", { name: "Submit review" }).click();
  await c.waitForTimeout(2000);
  writeFileSync("/tmp/claude-0/audit/client-state.json", JSON.stringify(await ctx.storageState()));

  // After approval: a delivery render of Low Tide (v3).
  await newVersion(page, album, 3, "Low Tide", "low-tide.mp3", "low_tide_master_gapless.mp3");

  writeFileSync("/tmp/claude-0/audit/state.json", JSON.stringify(await page.context().storageState()));
  writeFileSync("/tmp/claude-0/audit/paths.json", JSON.stringify({ album, single, draft, shares }));
});
