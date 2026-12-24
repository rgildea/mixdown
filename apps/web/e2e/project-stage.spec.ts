import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { adminAddTrack, adminAddVersion, adminCreateTrack, adminInviteAndCreate, adminSql, userRpc } from "./tamper";
import { DEV } from "./users";

// A project's stage, whose turn it is and the next step (#229), on the Projects list and the project page, as a project
// goes from empty to delivered. The rules' edge cases are unit/stage-rules.spec.ts; who may read it is
// project_progress.test.sql; the client's own opening is link-opened.spec.ts.

const line = (page: Page) => page.getByTestId("stage-line");
/** One reviewer's sent verdict on each track's current version, as the studio's own user (only the rows matter here). */
const review = (projectId: string, name: string, verdicts: Record<string, "approve" | "request_changes">) =>
  adminSql(`
    with s as (insert into public.review_submissions (project_id, actor_id, display_name)
               select id, created_by, '${name}' from public.projects where id = '${projectId}' returning id, actor_id)
    insert into public.review_actions (submission_id, track_id, version_id, action, actor_id, display_name)
    select s.id, t.id, t.current_version_id, v.verdict, s.actor_id, '${name}'
    from s, public.tracks t
    join (values ${Object.entries(verdicts).map(([t, v]) => `('${t}'::uuid, '${v}')`).join(", ")}) as v (track, verdict) on v.track = t.id;`);

test("a project's stage and turn, from empty to delivered", async ({ page }) => {
  test.slow(); // both pages at every stage
  const stamp = Date.now();
  await signIn(page, DEV);
  const a = await adminCreateTrack(DEV, `Stage ${stamp}`);
  const projectId = a.project_id;
  const b = await adminAddTrack(DEV, projectId, `Coda ${stamp}`);
  const group = (name: string) =>
    page.getByRole("table", { name: "Projects" }).locator("tbody").filter({ has: page.getByRole("rowheader", { name: new RegExp(`^${name}`) }) });
  /** The stage line on the project page, then the same project's row under its group on the list. */
  const expectStage = async (header: string | RegExp, turn: string, row: string | RegExp) => {
    await page.goto(`/projects/${projectId}`);
    await expect(line(page)).toHaveText(header);
    await page.goto("/projects");
    await expect(group(turn).getByRole("row", { name: `Stage ${stamp}` }).getByRole("cell").nth(1)).toHaveText(row);
  };

  await expectStage("DraftYour turn: add a mix.", "Your turn", "DraftNext: add a mix");
  await adminAddVersion(DEV, a.id, 1);
  await adminAddVersion(DEV, b, 1);
  await expectStage("DraftYour turn: share it with your client.", "Your turn", "DraftNext: share it with your client");

  adminSql(`
    insert into public.share_links (project_id, token, created_by)
    select id, 'e2e229_${stamp}_${"x".repeat(20)}', created_by from public.projects where id = '${projectId}';`);
  await expectStage(/^In reviewClient’s turn\. Not opened yet\. Shared (just now|1 min ago)\.$/, "Client’s turn", "In reviewNot opened yet");

  // Opened, one track approved and a comment left: still the client's turn, until they send a review that asks for changes.
  adminSql(`insert into public.share_link_opens (share_link_id, first_opened_at, last_opened_at)
    select id, now() - interval '3 hours', now() - interval '3 hours' from public.share_links where project_id = '${projectId}';`);
  adminSql(`insert into public.comments (track_id, version_id, at_ms, body, author_user_id, author_name)
    select id, current_version_id, 1000, 'More snare', created_by, 'K.T.' from public.tracks where id = '${b}';`);
  review(projectId, "K.T.", { [a.id]: "approve" });
  await expectStage(/^In reviewClient’s turn\. Opened 3 h ago\.$/, "Client’s turn", "In reviewOpened 3 h ago · 1 of 2 approved · 1 open comment");

  review(projectId, "K.T.", { [b]: "request_changes" });
  await expectStage(`Changes requestedYour turn: upload a new mix of Coda ${stamp}.`, "Your turn", "Changes requestedNext: a new mix for 1 track · 1 open comment");
  // The project opens on the track with the request, not track 1 (F4 of #918); the name in the line goes there too.
  await page.goto(`/projects/${projectId}`);
  const row = page.getByRole("table", { name: "Tracks" }).getByRole("row", { name: `Coda ${stamp}`, exact: true });
  await expect(row).toHaveAttribute("aria-current", "true");
  await page.goto(`/projects/${projectId}?track=${a.id}`);
  await expect(row).not.toHaveAttribute("aria-current", "true");
  await line(page).getByRole("link", { name: `Coda ${stamp}` }).click();
  await expect(row).toHaveAttribute("aria-current", "true");

  // Someone else approves the same version: approved wins (ADR 0020), and the request still shows on its track.
  review(projectId, "J.M.", { [b]: "approve" });
  await expectStage("ApprovedYour turn: release the files.", "Your turn", "ApprovedNext: release the files · 1 open comment");
  await page.goto(`/projects/${projectId}`);
  await expect(row).toContainText("Changes requested by K.T.");
  await expect(page.getByRole("link", { name: "Release files" })).toHaveClass(/bg-primary/);
  adminSql(`update public.projects set payment_required = true where id = '${projectId}';`);
  await expectStage(
    "ApprovedYour turn: release the files. They stay locked until you mark it paid.",
    "Your turn",
    "ApprovedNext: release the files, locked until paid · 1 open comment",
  );

  const released = await userRpc(page, "release_delivery", {
    p_project_id: projectId,
    p_payment: "required",
    p_versions: [a.id, b].map((id) => ({ track_id: id, version_id: adminSql(`select current_version_id from public.tracks where id = '${id}'`) })),
  });
  expect(released.status).toBe(200);
  await expectStage(
    "Waiting for paymentClient’s turn. Files unlock when you mark it paid. Mark as paid or withdraw",
    "Client’s turn",
    "Waiting for paymentFiles unlock when you mark it paid · 1 open comment",
  );
  expect((await userRpc(page, "mark_delivery_paid", { p_delivery_id: released.body, p_paid: true })).status).toBeLessThan(300);
  await expectStage(/^DeliveredDone\. Files released \w+ \d+\. View delivery$/, "Delivered", "Delivered1 open comment");

  // With its comment resolved, the request on the approved version names no next step: the stage line does.
  adminSql(`update public.comments set resolved_at = now() where track_id = '${b}';`);
  await page.goto(`/projects/${projectId}`);
  await expect(page.getByRole("row", { name: `Change requests on Coda ${stamp}` })).toHaveText("K.T. asked for changes on v1. The comment is resolved.");
});

test("a studio with 200 projects gets its list, every row with its stage", async ({ page }) => {
  const email = `many-${Date.now()}-${test.info().repeatEachIndex}@example.test`;
  await adminInviteAndCreate(email);
  adminSql(`insert into public.terms_acceptances (user_id, version) select id, private.terms_version() from auth.users where email = '${email}';`);
  await signIn(page, email);
  adminSql(`
    with w as (select m.workspace_id, m.user_id from public.workspace_members m join auth.users u on u.id = m.user_id where u.email = '${email}'),
    p as (insert into public.projects (workspace_id, created_by, title) select workspace_id, user_id, 'Project ' || n from w, generate_series(1, 200) n
          returning id, workspace_id, created_by)
    insert into public.tracks (workspace_id, created_by, project_id, title, position)
    select workspace_id, created_by, id, 'Track ' || n, n from p, generate_series(1, 5) n;`);
  await page.goto("/projects");
  const table = page.getByRole("table", { name: "Projects" });
  await expect(table.getByRole("rowheader", { name: "Your turn 200" })).toBeVisible();
  await expect(table.getByText("Next: add a mix").locator("visible=true")).toHaveCount(200);
});
