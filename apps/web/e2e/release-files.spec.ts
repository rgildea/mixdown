import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { adminAddTrack, adminAddVersion, adminCreateTrack, adminSql, captureAction, decodeSession, replayAction } from "./tamper";
import { DEV, DEV2 } from "./users";

// Release files (#103, ADR 0025, mockup B): mark a delivery render, release one version per track with an explicit
// payment choice, see it delivered on the project page, then withdraw. The database's refusals (deletes while active,
// who may release) are pgTAP's; here, one tamper test that another studio can't release through the Server Action.

const sheet = (page: Page) => page.getByRole("table", { name: "Tracks" });
const row = (page: Page, title: string) => sheet(page).getByRole("row", { name: title, exact: true });

/** An album: A (v1 approved by J.M. through the database, then v2 uploaded) and B (v1, not approved). */
async function setUp(page: Page) {
  const stamp = Date.now();
  const a = `Low tide ${stamp}`;
  const b = `Coda ${stamp}`;
  // Sign in first: adminAddVersion mints a magic link for DEV, and a sign-in email right after one is refused (1 s apart).
  await signIn(page, DEV);
  const track = await adminCreateTrack(DEV, `Album ${stamp}`);
  // adminCreateTrack names the track after the project; rename it so the project is an album of A and B.
  adminSql(`update public.tracks set title = '${a}' where id = '${track.id}'`);
  const trackB = await adminAddTrack(DEV, track.project_id, b);
  await adminAddVersion(DEV, track.id, 1);
  await adminAddVersion(DEV, trackB, 1);
  const v1 = adminSql(`select id from public.versions where track_id = '${track.id}' and version_number = 1`);
  const user = decodeSession(await page.context().cookies())!.user!.id;
  adminSql(`
    with s as (insert into public.review_submissions (project_id, actor_id, display_name)
               values ('${track.project_id}', '${user}', 'J.M.') returning id)
    insert into public.review_actions (submission_id, track_id, version_id, action, actor_id, display_name)
    select s.id, '${track.id}', '${v1}', 'approve', '${user}', 'J.M.' from s;`);
  await adminAddVersion(DEV, track.id, 2);
  return { a, b, projectId: track.project_id, trackA: track.id, trackB };
}

test("mark a delivery render, release, see it delivered, withdraw", async ({ page }) => {
  test.slow(); // several page loads and admin setup
  const { a, b, projectId } = await setUp(page);
  await page.goto(`/projects/${projectId}`);

  // A has an approval: Release files is the amber action, Add track steps down.
  const release = page.getByRole("link", { name: "Release files" });
  await expect(release).toHaveClass(/bg-primary/);
  await expect(page.getByRole("link", { name: "Add track" })).not.toHaveClass(/bg-primary/);

  // v2 of an approved track just uploaded: the studio is asked whether it's the file to deliver in v1's place.
  const question = page.getByTestId("render-question");
  await expect(question).toHaveCount(1);
  await expect(question).toContainText("v1 is approved, and v2 just uploaded.");
  await question.getByRole("button", { name: "Deliver v2 instead of v1" }).click();
  await expect(question).toHaveCount(0);
  // The render isn't what clients review: v1 is current again.
  await expect
    .poll(() => adminSql(`select v.version_number from public.tracks t join public.versions v on v.id = t.current_version_id where t.title = '${a}'`))
    .toBe("1");

  await release.click();
  await expect(page).toHaveURL(`/projects/${projectId}/delivery`);
  await expect(page.getByRole("heading", { level: 1, name: "Release files" })).toBeVisible();
  const tracks = page.getByTestId("release-track");
  await expect(tracks).toHaveCount(2);
  // A delivers its render by default; B isn't approved and warns, without blocking.
  await expect(tracks.nth(0).getByRole("combobox", { name: a })).toHaveValue(
    adminSql(`select v.id from public.versions v join public.tracks t on t.id = v.track_id where t.title = '${a}' and v.version_number = 2`),
  );
  await expect(tracks.nth(0)).toContainText("Delivery render of approved v1");
  await expect(tracks.nth(1).getByTestId("unapproved-warning")).toHaveText(/Not approved yet\. It goes out as it is if you release now\./);
  // No payment choice yet: nothing to release.
  const go = page.getByRole("button", { name: "Release files" });
  await expect(go).toBeDisabled();
  await page.getByRole("radio", { name: /Free download/ }).check();
  await go.click();

  // The delivery: released, free, both tracks with the file and what it stands for.
  await expect(page.getByRole("heading", { level: 1, name: "Delivery" })).toBeVisible();
  const delivery = page.getByRole("region", { name: "Delivery" });
  await expect(delivery).toContainText("Released");
  await expect(delivery).toContainText("Free download · 2 tracks");
  await expect(delivery.getByRole("listitem").nth(0)).toContainText("stands for approved v1");
  await expect(delivery.getByRole("listitem").nth(1)).toContainText("not approved");

  // The project page says so: ● Delivered in the header, and each track's delivered version.
  await page.getByRole("link", { name: "Done" }).click();
  await expect(page.getByRole("link", { name: "Delivered, open the delivery" })).toBeVisible();
  await expect(page.getByTestId("delivered-tag")).toContainText("Delivered");
  await expect(row(page, a).getByTestId("track-status")).toContainText("Delivered v2for approved v1");
  await expect(row(page, b).getByTestId("track-status")).toContainText("Delivered v1");

  // Withdraw ends it: Release files again.
  await page.getByRole("link", { name: "Delivered, open the delivery" }).click();
  await page.getByRole("button", { name: "Withdraw…" }).click();
  await page.getByRole("dialog", { name: /Withdraw the delivery/ }).getByRole("button", { name: "Withdraw delivery" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Release files" })).toBeVisible();
  expect(adminSql(`select count(*) from public.deliveries where project_id = '${projectId}' and withdrawn_at is not null`)).toBe("1");
});

test("tamper: another studio can't release a project's files through the Server Action", async ({ page, browser }) => {
  const { projectId, trackA, trackB } = await setUp(page);
  await page.goto(`/projects/${projectId}/delivery`);
  await page.getByRole("radio", { name: /Require payment/ }).check();
  // Captured from the studio's form (never sent), then replayed.
  const call = await captureAction(page, () => page.getByRole("button", { name: "Release files" }).click());
  const versions = [trackA, trackB].map((t) => ({
    trackId: t,
    versionId: adminSql(`select current_version_id from public.tracks where id = '${t}'`),
  }));
  const args = [{ projectId, payment: "required", versions }];
  const other = await browser.newPage();
  await signIn(other, DEV2);
  expect(await replayAction(other.request, call, args)).toEqual({ ok: false, error: "You can't release this project's files." });
  expect(adminSql(`select count(*) from public.deliveries where project_id = '${projectId}'`)).toBe("0");
  // Positive control: the studio's own session releases with the same call.
  expect(await replayAction(page.request, call, args)).toEqual({ ok: true });
  expect(adminSql(`select payment from public.deliveries where project_id = '${projectId}'`)).toBe("required");
  await other.close();
});
