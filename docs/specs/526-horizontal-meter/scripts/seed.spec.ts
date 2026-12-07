// #526 mockups: the data they're drawn on. Not app code, not a test: run by hand. Copy into apps/web/e2e/, run alone
// (`npx playwright test e2e/seed.spec.ts --project chromium --workers 1`) against `npm run dev`, then delete the copy.
// Audio: a 200 s MP3 made with ffmpeg's aevalsrc in /tmp/m526/audio/. Writes the session state and paths to /tmp/m526/.
import { expect, test } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { signIn } from "./mailpit";
import { DEV } from "./users";
import { newProject, TRACK_URL } from "./projects";

test("seed", async ({ page }) => {
  test.setTimeout(300_000);
  await signIn(page, DEV);
  const project = await newProject(page, "Slow Burn", { artist: "Marlow Reed", client: "M.R." });
  await page.goto(`${project}/tracks/new`);
  await page.getByLabel("Title").fill("Slow Burn");
  await page.getByLabel("Mix").setInputFiles({ name: "slow_burn_mix2_vox_up.mp3", mimeType: "audio/mpeg", buffer: readFileSync("/tmp/m526/audio/slow-burn.mp3") });
  await page.getByRole("button", { name: "Add track and upload" }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 60_000 });
  await expect(page.getByText(/Uploading/)).toHaveCount(0, { timeout: 60_000 });
  await page.waitForTimeout(1500);
  writeFileSync("/tmp/m526/state.json", JSON.stringify(await page.context().storageState()));
  writeFileSync("/tmp/m526/paths.json", JSON.stringify({ project, track: page.url() }));
});
