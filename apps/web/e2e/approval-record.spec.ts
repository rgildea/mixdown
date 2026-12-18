import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { clientPage, createProjectLink, revokeProjectLink } from "./share";
import { adminAddTrack, adminAddVersion, adminCreateTrack, adminSql, decodeSession, publicAuth } from "./tamper";
import { DEV, DEV2 } from "./users";

// The approval record (#235, mockup A): every review action per track, withdrawn approvals kept and marked, for the
// studio and for guests with the link; the quiet withdrawn line on the project page and the review sheet links to it.

const sheet = (page: Page) => page.getByRole("table", { name: "Tracks" });
const row = (page: Page, title: string) => sheet(page).getByRole("row", { name: title, exact: true });
/** The open track's verdict in the player (#624). */
const pick = (page: Page, title: string, verdict: "Approve" | "Request changes") =>
  page.getByRole("group", { name: `Your review of ${title}` }).getByRole("button", { name: verdict, exact: true });
const bar = (page: Page) => page.getByRole("region", { name: "Your review", exact: true });
const block = (page: Page, title: string) => page.getByRole("region", { name: title, exact: true });

/** A 2-track project with one version each (admin setup) and its share link. Track A is named after the project. */
async function setUp(page: Page, stamp: number) {
  const a = `Night drive ${stamp}`;
  const b = `Overpass ${stamp}`;
  // Sign in first: adminAddVersion mints a magic link for DEV, and a sign-in email right after one is refused (1 s apart).
  await signIn(page, DEV);
  const track = await adminCreateTrack(DEV, a);
  const trackB = await adminAddTrack(DEV, track.project_id, b);
  await adminAddVersion(DEV, track.id, 1);
  await adminAddVersion(DEV, trackB, 1);
  await page.goto(`/projects/${track.project_id}`);
  const { sharePath } = await createProjectLink(page);
  return { a, b, trackA: track.id, projectId: track.project_id, sharePath };
}

test("the record lists every review, withdrawn approvals kept, for the studio and the client", async ({ page, browser }) => {
  test.slow(); // two browsers and several page loads
  const stamp = Date.now();
  const { a, b, trackA, projectId, sharePath } = await setUp(page, stamp);
  // No review yet: no "Approval record" in the ⋯ menu (#462).
  await page.getByRole("button", { name: "Project actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Edit details…" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Approval record" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // The guest approves A and requests changes on B (a comment on B says why, #637; the note is extra), then withdraws A.
  // The guest's browser is in New York while the server runs in UTC: times must be the viewer's (#235 review).
  const gctx = await browser.newContext({ timezoneId: "America/New_York" });
  const g = { ctx: gctx, page: await gctx.newPage() };
  await g.page.goto(sharePath);
  await g.page.getByRole("button", { name: "Listen" }).click();
  await expect(g.page).toHaveURL(/\/review\//);
  await expect(bar(g.page)).toBeVisible();
  const guestIdToken = decodeSession(await gctx.cookies())?.access_token ?? "";
  const guestId = (JSON.parse(Buffer.from(guestIdToken.split(".")[1] ?? "", "base64url").toString() || "{}") as { sub?: string }).sub;
  adminSql(
    `insert into public.comments (track_id, version_id, at_ms, body, author_user_id, author_name)
     select id, current_version_id, null, 'Vocal buried', '${guestId}', 'D.K.' from public.tracks where title = '${b}'`,
  );
  await g.page.reload();
  await pick(g.page, a, "Approve").click();
  await row(g.page, b).getByRole("link", { name: b }).click();
  await pick(g.page, b, "Request changes").click();
  await bar(g.page).getByRole("button", { name: "Submit review" }).click();
  const dialog = g.page.getByRole("dialog", { name: "Send your review?" });
  await dialog.getByLabel(/Note to the studio/).fill("Bass is muddy under the bridge.");
  await dialog.getByLabel("Your name").fill("D.K.");
  await dialog.getByRole("button", { name: "Send review" }).click();
  await expect(bar(g.page).getByText("Review sent")).toBeVisible();
  await expect(row(g.page, a).getByTestId("withdrawn-line")).toHaveCount(0);
  // Withdrawing lives in Change (#624, review C4), on the track's own verdict in the player.
  await bar(g.page).getByRole("button", { name: "Change" }).click();
  // Nothing is to go (#774): A's approval stands, and B's change request on its current version is already sent.
  await expect(bar(g.page).getByTestId("review-counts")).toContainText("0 to go");
  await row(g.page, a).getByRole("link", { name: a }).click();
  await g.page.getByTestId("verdict").getByRole("button", { name: "Withdraw" }).click();
  await g.page.getByRole("dialog", { name: /^Withdraw your approval of / }).getByRole("button", { name: "Withdraw approval" }).click();
  // Withdrawn, A is to go again; B still isn't.
  await expect(bar(g.page).getByTestId("review-counts")).toContainText("1 to go");
  // The withdrawal doesn't vanish: a quiet line under the title, live from the fresh status.
  const line = row(g.page, a).getByTestId("withdrawn-line");
  await expect(line).toHaveText(/^Approved by D\.K\. \w{3} \d{1,2} · withdrawn \w{3} \d{1,2}$/);
  await expect(line).toHaveAttribute("href", `/review/${projectId}/record#track-${trackA}`);

  // The client's record: no studio header, both tracks, the withdrawn approval greyed in place.
  await g.page.getByRole("link", { name: "Approval record" }).click();
  await expect(g.page).toHaveURL(`/review/${projectId}/record`);
  await expect(g.page.getByRole("heading", { level: 1, name: "Approval record" })).toBeVisible();
  await expect(g.page.getByRole("link", { name: "Profile" })).toHaveCount(0);
  const ga = block(g.page, a);
  await expect(ga).toContainText("In review");
  await expect(ga.getByTestId("record-entry")).toHaveCount(1);
  await expect(ga.getByTestId("record-entry")).toContainText(/Approved · withdrawn/);
  await expect(ga.getByTestId("record-entry")).toContainText("Withdrawn by D.K.");
  await expect(ga.getByTestId("record-entry")).toContainText("D.K.guest");
  // The review's note once, in the Reviews block above the tracks (#466 B), not under each track it covered.
  const reviews = g.page.getByRole("region", { name: "Reviews" });
  await expect(reviews.getByTestId("record-review")).toHaveCount(1);
  await expect(reviews.getByTestId("record-review")).toContainText("D.K.guest");
  await expect(reviews.getByTestId("record-review")).toContainText("2 tracks: 1 approved, 1 changes requested");
  await expect(reviews.getByTestId("record-review")).toContainText("“Bass is muddy under the bridge.”");
  await expect(g.page.getByText("Bass is muddy under the bridge.").filter({ visible: true })).toHaveCount(1);
  const gb = block(g.page, b);
  await expect(gb).toContainText("Changes requested");
  await expect(gb).toContainText("on v1");
  await expect(gb.getByTestId("record-entry")).not.toContainText("Bass is muddy");
  await expect(g.page.getByRole("button", { name: "Print or save as PDF" })).toBeVisible();
  // After a full load, each time reads in New York time (what the browser itself formats from the stored instant).
  await g.page.reload();
  const when = ga.getByTestId("record-entry").locator("time").first();
  const iso = await when.getAttribute("datetime");
  const expected = new Date(iso!).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  await expect(when).toContainText(expected);

  // Print: the paper layout replaces the screen blocks, with the printed time and every row.
  await g.page.emulateMedia({ media: "print" });
  await expect(g.page.getByRole("button", { name: "Print or save as PDF" })).toBeHidden();
  await expect(g.page.getByRole("heading", { level: 1, name: /approval record$/ })).toBeVisible();
  await expect(g.page.getByText(/^Printed /)).toBeVisible();
  await expect(g.page.getByRole("cell", { name: /Approved, withdrawn .* by D\.K\./ })).toBeVisible();
  await expect(g.page.getByText("“Bass is muddy under the bridge.”").filter({ visible: true })).toHaveCount(1); // once in print too (#466)
  await g.page.emulateMedia({ media: "screen" });

  // The studio: Approval record in the ⋯ menu (#462) opens the record; the withdrawn line on A's row leads to A's block.
  await page.goto(`/projects/${projectId}`);
  // Opened with the keyboard: Space activates the link item too.
  await page.getByRole("button", { name: "Project actions" }).focus();
  await page.keyboard.press("Enter");
  // The menu focuses its first item once it opens; wait for that before moving, or it takes focus back.
  await expect(page.getByRole("menuitem", { name: "Edit details…" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Extra files…" })).toBeFocused(); // #576
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Approval record" })).toBeFocused();
  await page.keyboard.press(" ");
  await expect(page).toHaveURL(`/projects/${projectId}/record`);
  await expect(page.getByRole("heading", { level: 1, name: "Approval record" })).toBeVisible();
  await page.goBack();
  const studioLine = row(page, a).getByTestId("withdrawn-line");
  await expect(studioLine).toContainText("Approved by D.K.");
  // The withdrawn line sits under the version and length line, which still shows (#621).
  await expect(row(page, a).getByRole("cell").nth(2)).toContainText(/v\d+ · /);
  await studioLine.click();
  await expect(page).toHaveURL(`/projects/${projectId}/record#track-${trackA}`);
  await expect(block(page, a).getByTestId("record-entry")).toContainText("Withdrawn by D.K.");
  await expect(block(page, b)).toContainText("Changes requested");

  // Revoked, the guest's record is gone like the rest of the project.
  await revokeProjectLink(page, `${new URL(page.url()).origin}/projects/${projectId}`);
  await g.page.goto(`/review/${projectId}/record`);
  await expect(g.page.getByRole("heading", { name: "Approval record" })).toHaveCount(0);
  await g.ctx.close();
});

test("tamper: another studio can't read a project's approval record", async ({ page, browser }) => {
  await signIn(page, DEV); // before adminAddVersion's magic link (see setUp)
  const track = await adminCreateTrack(DEV, `Private record ${Date.now()}`);
  await adminAddVersion(DEV, track.id, 1);
  // A review on it, recorded as the studio (setup straight in the database): the record has a row to leak.
  adminSql(`
    with u as (select id from auth.users where email = '${DEV}'),
    s as (
      insert into public.review_submissions (project_id, actor_id, display_name, recorded_by)
      select '${track.project_id}', u.id, 'J.M.', u.id from u returning id, actor_id
    )
    insert into public.review_actions (submission_id, track_id, version_id, action, actor_id, display_name, recorded_by)
    select s.id, so.id, so.current_version_id, 'approve', s.actor_id, 'J.M.', s.actor_id
    from s, public.tracks so where so.id = '${track.id}';`);
  await page.goto(`/projects/${track.project_id}/record`);
  await expect(page.getByTestId("record-entry")).toHaveCount(1); // positive control: the studio sees it

  const { ctx, page: other } = await clientPage(browser);
  await signIn(other, DEV2);
  // The pages: not found for another studio's project.
  expect((await other.goto(`/projects/${track.project_id}/record`))?.status()).toBe(404);
  expect((await other.goto(`/review/${track.project_id}/record`))?.status()).toBe(404);
  // The function itself, called with DEV2's own session: no rows.
  const token = decodeSession(await ctx.cookies())?.access_token;
  const { auth, anon } = publicAuth();
  const rpc = await fetch(`${auth.replace(/\/auth\/v1$/, "/rest/v1")}/rpc/project_approval_record`, {
    method: "POST",
    headers: { apikey: anon, Authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ p_project_id: track.project_id }),
  });
  expect(rpc.status).toBe(200);
  expect(await rpc.json()).toEqual([]);
  await ctx.close();
});
