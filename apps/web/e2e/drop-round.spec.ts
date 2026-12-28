import { expect, test, type Page } from "@playwright/test";
import { audio, dragFiles, text, type Drop } from "./drag";
import { signIn } from "./mailpit";
import { adminAddTrack, adminAddVersion, adminCreateTrack, adminSql, decodeSession } from "./tamper";
import { DEV } from "./users";

// A round of mixes dropped on the project page (#336): files that match a track become its next version, once the
// engineer has said so and seen where each one goes. What counts as a match is in unit/match-rules.spec.ts.
test.describe.configure({ mode: "parallel" });

const row = (page: Page, title: string) => page.getByRole("table", { name: "Tracks" }).getByRole("row", { name: title, exact: true });
const rowTitles = (page: Page) =>
  page.locator("tr[data-track-row]").evaluateAll((rows) => rows.map((r) => r.getAttribute("aria-label")));

/** An album with these tracks, each with a v1, open on the first one. Returns the track ids. */
async function album(page: Page, titles: string[]) {
  await signIn(page, DEV);
  const first = await adminCreateTrack(DEV, `Round ${Date.now()}`);
  adminSql(`update public.tracks set title = '${titles[0]}' where id = '${first.id}'`);
  const ids = [first.id];
  for (const t of titles.slice(1)) ids.push(await adminAddTrack(DEV, first.project_id, t));
  for (const id of ids) await adminAddVersion(DEV, id, 1);
  await page.goto(`/projects/${first.project_id}?track=${first.id}`);
  await expect(page.locator("tr[data-track-row]")).toHaveCount(titles.length);
  return ids;
}

async function dropOnPage(page: Page, files: Drop[]) {
  const heading = page.locator("main h1");
  const dataTransfer = await dragFiles(page, heading, files);
  await expect(page.getByTestId("drop-badge")).toBeVisible(); // a drop sent sooner can arrive before its own dragenter
  await heading.dispatchEvent("drop", { dataTransfer });
  await expect(page.getByTestId("drop-badge")).toHaveCount(0);
}

const versions = (trackId: string) => Number(adminSql(`select count(*) from public.versions where track_id = '${trackId}'`));

test("a mixed round: each file's track is shown, two for one track can't both go, then versions and new tracks upload", { tag: "@webkit" }, async ({ page }) => {
  test.setTimeout(90_000);
  const [headlights, overpass] = await album(page, ["Headlights", "Overpass"]);
  const opened = page.url();
  await dropOnPage(page, [audio("01 headlights_v2 FINAL.wav"), audio("Overpass mix 2.wav"), audio("Overpass mix 3.wav"), audio("Outro.wav"), text("notes.txt")]);

  const ask = page.getByRole("dialog", { name: "New versions or new tracks?" });
  await expect(ask).toContainText("3 of 4 files match a track in this project.");
  await expect(ask).toContainText("Left out notes.txt");
  await ask.getByRole("button", { name: "New versions" }).click();

  const plan = page.getByRole("dialog", { name: "Where each file goes" });
  const target = (file: string) => plan.getByRole("combobox", { name: file });
  await expect(target("01 headlights_v2 FINAL.wav")).toBeFocused();
  await expect(target("01 headlights_v2 FINAL.wav").locator("option:checked")).toHaveText("v2 of Headlights");
  await expect(target("Overpass mix 2.wav").locator("option:checked")).toHaveText("v2 of Overpass");
  await expect(target("Outro.wav").locator("option:checked")).toHaveText("New track");

  const upload = plan.getByRole("button", { name: "Upload 4 files" });
  await expect(plan.getByText("2 files are set to Overpass, and it takes one. Change the others.")).toHaveCount(2);
  await expect(upload).toBeDisabled();
  await target("Overpass mix 2.wav").selectOption({ label: "New track" });
  await expect(plan.getByText(/files are set to/)).toHaveCount(0);
  await upload.click();

  await expect(plan).toBeHidden();
  await expect(row(page, "Headlights")).toContainText("v2", { timeout: 30_000 });
  await expect(row(page, "Overpass")).toContainText("v2", { timeout: 30_000 });
  await expect(row(page, "Outro")).toContainText("v1", { timeout: 30_000 });
  await expect(page.getByTestId("track-upload-status")).toHaveCount(0, { timeout: 30_000 });
  expect(await rowTitles(page)).toEqual(["Headlights", "Overpass", "Outro", "Overpass mix 2"]);
  expect([versions(headlights), versions(overpass)]).toEqual([2, 2]);
  expect(page.url()).toBe(opened); // a round never opens its tracks as they finish
});

test("a file that matches several tracks starts as a new track; Cancel uploads nothing; New tracks adds them all", async ({ page }) => {
  test.setTimeout(90_000);
  const ids = await album(page, ["Headlights", "Overpass", "Overpass"]);
  const ask = page.getByRole("dialog", { name: "New versions or new tracks?" });
  const files = [audio("Headlights v2.wav"), audio("Overpass v2.wav")];
  await dropOnPage(page, files);
  await ask.getByRole("button", { name: "New versions" }).click();
  const plan = page.getByRole("dialog", { name: "Where each file goes" });
  const overpass = plan.getByRole("combobox", { name: "Overpass v2.wav" });
  await expect(overpass.locator("option:checked")).toHaveText("New track");
  await expect(plan).toContainText("2 tracks match. Pick one if this is its next version.");
  await expect(overpass.locator("option")).toHaveText(["New track", "v2 of Headlights", "v2 of Overpass (track 02)", "v2 of Overpass (track 03)"]);
  await plan.getByRole("button", { name: "Cancel" }).click();
  await expect(plan).toBeHidden();
  await page.reload();
  await expect(page.locator("tr[data-track-row]")).toHaveCount(3);
  expect(ids.map(versions)).toEqual([1, 1, 1]);

  await dropOnPage(page, files);
  await ask.getByRole("button", { name: "New tracks" }).click(); // asked again, not the plan it was left on
  await expect(page.locator("tr[data-track-row]")).toHaveCount(5, { timeout: 30_000 });
  expect(await rowTitles(page)).toEqual(["Headlights", "Overpass", "Overpass", "Headlights v2", "Overpass v2"]);
  await expect(page.getByTestId("track-upload-status")).toHaveCount(0, { timeout: 30_000 });
  expect(ids.map(versions)).toEqual([1, 1, 1]);
});

test("a file named like a renamed track's latest file is its next version", async ({ page }) => {
  const [headlights] = await album(page, ["Headlights", "Overpass"]);
  adminSql(`update public.versions set original_filename = 'HL- rough 2026-12-20 Mix A.wav' where track_id = '${headlights}'`);
  await page.reload();
  await dropOnPage(page, [audio("HL- rough 2026-12-28 Mix B.wav")]);
  const ask = page.getByRole("dialog", { name: "New version or new track?" });
  await expect(ask).toContainText("This file matches a track in this project.");
  await ask.getByRole("button", { name: "New version" }).click();
  await expect(page.getByRole("combobox", { name: "HL- rough 2026-12-28 Mix B.wav" }).locator("option:checked")).toHaveText("v2 of Headlights");
});

test("a file for an approved track asks what it is before it uploads (#585)", async ({ page }) => {
  test.setTimeout(90_000);
  const [headlights, overpass] = await album(page, ["Headlights", "Overpass"]);
  const user = decodeSession(await page.context().cookies())!.user!.id;
  for (const id of [headlights, overpass])
    adminSql(`
      with s as (insert into public.review_submissions (project_id, actor_id, display_name)
                 select project_id, '${user}', 'J.M.' from public.tracks where id = '${id}' returning id)
      insert into public.review_actions (submission_id, track_id, version_id, action, actor_id, display_name)
      select s.id, '${id}', v.id, 'approve', '${user}', 'J.M.' from s, public.versions v where v.track_id = '${id}';`);
  await page.reload();

  await dropOnPage(page, [audio("Headlights v2.wav"), audio("Overpass v2.wav")]);
  await page.getByRole("button", { name: "New versions" }).click();
  const plan = page.getByRole("dialog", { name: "Where each file goes" });
  const file = (name: string) => plan.getByRole("listitem", { name });
  await expect(file("Headlights v2.wav")).toContainText("J.M. approved v1. What is Headlights v2.wav?");
  await file("Headlights v2.wav").getByRole("radio", { name: /A new mix for review/ }).check();
  await expect(file("Overpass v2.wav").getByRole("radio", { name: /The file to deliver instead of v1/ })).toBeChecked();
  await plan.getByRole("button", { name: "Upload 2 files" }).click();

  await expect.poll(() => [versions(headlights), versions(overpass)], { timeout: 30_000 }).toEqual([2, 2]);
  // The new mix is current; the delivery render leaves the approved v1 current.
  const current = (id: string) =>
    adminSql(`select v.version_number from public.tracks t join public.versions v on v.id = t.current_version_id where t.id = '${id}'`);
  expect([current(headlights), current(overpass)]).toEqual(["2", "1"]);
});
