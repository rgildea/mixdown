// #573 mockup seed. Copy into apps/web/e2e/, run alone (npx playwright test e2e/seed.spec.ts --project chromium
// --workers 1) against npm run dev, then delete the copy. Saves the studio's session and paths to /tmp/s573/, and shoots
// the real refusal (limit lowered for the shot, then put back).
import { expect, test } from "@playwright/test";
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { signIn } from "./mailpit";
import { DEV } from "./users";
import { newProject, TRACK_URL, uploadNextVersion } from "./projects";

const O = "/tmp/s573/";
const sql = (q: string) =>
  execSync(`psql postgresql://postgres:postgres@127.0.0.1:55322/postgres -Atc "${q}"`).toString().trim();
const mp3 = (name: string) => ({ name, mimeType: "audio/mpeg", buffer: readFileSync("e2e/fixtures/tone-15min-8kbps.mp3") });

test("seed", async ({ page }) => {
  test.setTimeout(300_000);
  await signIn(page, DEV);
  const paths: Record<string, string> = {};
  for (const [key, title] of [["ep", "Harbour Lights EP"], ["single", "Night Bus"]] as const) {
    paths[key] = await newProject(page, title, { artist: "The Wrens", client: "J.M." });
    await page.goto(`${paths[key]}/tracks/new`);
    await page.getByLabel("Mix file").setInputFiles(mp3("night_bus_mix1.mp3"));
    await page.waitForTimeout(500);
    await page.getByLabel("Track title").fill(key === "ep" ? "Low Tide" : "Night Bus");
    await page.getByRole("button", { name: /Add track and upload/ }).click();
    await expect(page).toHaveURL(TRACK_URL, { timeout: 60_000 });
    await expect(page.getByText(/Uploading/)).toHaveCount(0, { timeout: 90_000 });
  }
  await page.context().storageState({ path: O + "state.json" });
  writeFileSync(O + "paths.json", JSON.stringify(paths));

  // The refusal, for real: leave less room than one more mix needs.
  const ws = sql(`select workspace_id from public.projects where id = '${paths.single.split("/").pop()}'`);
  sql(`update public.workspaces set storage_limit_bytes = private.storage_used('${ws}') + 300000 where id = '${ws}'`);
  try {
    for (const [name, opts] of [["refusal-desktop", { width: 1280, height: 720 }], ["refusal-phone", { width: 390, height: 844 }]] as const) {
      await page.setViewportSize(opts);
      await page.goto(paths.single);
      await uploadNextVersion(page, 2, mp3("night_bus_mix2.mp3"));
      await expect(page.getByText(/Not enough room/)).toBeVisible({ timeout: 20_000 });
      await page.screenshot({ path: `${O}${name}.png` });
    }
  } finally {
    sql(`update public.workspaces set storage_limit_bytes = 21474836480 where id = '${ws}'`);
  }
});
