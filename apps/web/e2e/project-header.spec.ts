import { expect, test, type Locator, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { adminAddTrack, adminAddVersion, adminCreateTrack, adminSql, decodeSession } from "./tamper";
import { DEV } from "./users";

// The project header (#696): its one amber button follows the project's next step (the rule's edge cases are unit
// tests of headerAction), and its buttons stay on one row, or two on a narrow phone, with ⋯ never alone (#683, #933). Delivery status as a tag:
// release-files.spec.ts (Delivered) and client-files.spec.ts (Waiting for payment, at 320 px).

const share = (page: Page) => page.getByRole("button", { name: /^Share/ });
const addTrack = (page: Page) => page.getByRole("button", { name: "Add track", exact: true });
const release = (page: Page) => page.getByRole("link", { name: "Release files" });
const amber = /bg-primary/;

test("amber follows the project: Choose files, then Share, then none in review, then Release files", async ({ page }) => {
  const stamp = Date.now();
  await signIn(page, DEV);
  const single = await adminCreateTrack(DEV, `Header ${stamp}`);
  const projectId = single.project_id;
  adminSql(`delete from public.tracks where id = '${single.id}'`);
  const path = `/projects/${projectId}`;

  // No tracks: the empty state's Choose files, and nothing in the header but ⋯ (#534, S10).
  await page.goto(path);
  await expect(page.getByRole("region", { name: "No tracks yet" }).getByRole("button", { name: "Choose files" })).toHaveClass(amber);
  for (const control of [share(page), addTrack(page), release(page)]) await expect(control).toHaveCount(0);

  // A track with no mix yet: Share and Add track show, neither amber (each player slot has its Upload mix, #534).
  const trackId = await adminAddTrack(DEV, projectId, `Opener ${stamp}`);
  await page.reload();
  for (const control of [share(page), addTrack(page)]) {
    await expect(control).toBeVisible(); // not.toHaveClass alone passes on a missing element
    await expect(control).not.toHaveClass(amber);
  }

  // A mix but no link: Share; Add track steps down.
  await adminAddVersion(DEV, trackId, 1);
  await page.reload();
  await expect(share(page)).toHaveClass(amber);
  await expect(addTrack(page)).toBeVisible();
  await expect(addTrack(page)).not.toHaveClass(amber);
  await expect(release(page)).not.toHaveClass(amber);

  // A live link and the track in review: nothing in the header is amber.
  adminSql(`
    insert into public.share_links (project_id, token, created_by)
    select id, 'e2e696_${stamp}_${"x".repeat(20)}', created_by from public.projects where id = '${projectId}';`);
  await page.reload();
  await expect(share(page)).toHaveAccessibleName("Share, link on");
  for (const control of [share(page), addTrack(page), release(page)]) await expect(control).not.toHaveClass(amber);

  // Every track approved, nothing released: Release files.
  const versionId = adminSql(`select id from public.versions where track_id = '${trackId}' and version_number = 1`);
  const user = decodeSession(await page.context().cookies())!.user!.id;
  adminSql(`
    with s as (insert into public.review_submissions (project_id, actor_id, display_name)
               values ('${projectId}', '${user}', 'J.M.') returning id)
    insert into public.review_actions (submission_id, track_id, version_id, action, actor_id, display_name)
    select s.id, '${trackId}', '${versionId}', 'approve', '${user}', 'J.M.' from s;`);
  await page.reload();
  await expect(release(page)).toHaveClass(amber);
  await expect(share(page)).not.toHaveClass(amber);
  await expect(addTrack(page)).not.toHaveClass(amber);

  // However long the meta line is, the buttons keep their one row beside it. On a narrow phone they take two, and ⋯ stays
  // beside Add track, on screen, with no sideways scroll (#683, #933).
  adminSql(`update public.projects set artist = '${"A long artist name ".repeat(8).trim()}' where id = '${projectId}'`);
  await page.reload();
  const menu = page.getByRole("button", { name: "Project actions" });
  const top = async (control: Locator) => (await control.boundingBox())!.y;
  for (const width of [1280, 640, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(menu).toBeInViewport();
    expect(await top(menu), `${width} px: ⋯ beside Add track`).toBe(await top(addTrack(page)));
    if (width > 320) expect(await top(menu), `${width} px: one row`).toBe(await top(share(page)));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
});
