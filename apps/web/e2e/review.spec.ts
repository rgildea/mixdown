import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { clientPage, wav, openShare, closeShare, createLinkIn } from "./share";
import { newProject, TRACK_URL, trackIdOf } from "./projects";
import { adminAddVersion, adminCreateTrack, adminSql, decodeSession, publicAuth, tamperAction } from "./tamper";
import { DEV } from "./users";

// Submit a review (#93, ADR 0020, mockup A): a verdict per track in the client's track sheet, sent once. Comments say
// what should change (#292): Request changes needs the reviewer's comment on that mix, or the note to the studio.
// One approval counts per track version; a new mix puts a track back in review; withdraw promotes the next approval.

const sheet = (page: Page) => page.getByRole("table", { name: "Tracks" });
const row = (page: Page, title: string) => sheet(page).getByRole("row", { name: title, exact: true });
const pick = (page: Page, title: string, verdict: "Approve" | "Request changes") =>
  row(page, title).getByRole("group", { name: `Your review of ${title}` }).getByRole("button", { name: verdict, exact: true });
const reviewCard = (page: Page) => page.getByRole("region", { name: "Your review" });

async function addTrack(page: Page, projectPath: string, title: string) {
  await page.goto(`${projectPath}/tracks/new`);
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Mix").setInputFiles({ name: `${title}.wav`, mimeType: "audio/wav", buffer: wav(4) });
  await page.getByRole("button", { name: "Add track and upload" }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 30_000 });
  return trackIdOf(page.url());
}

/** Posts a comment at the playhead on the open track, as a guest who may not have given a name yet. */
async function comment(page: Page, text: string, name: string) {
  await page.getByLabel("Comment", { exact: true }).focus();
  const nameField = page.getByLabel("Your name");
  if (await nameField.count()) await nameField.fill(name);
  await page.getByLabel("Comment", { exact: true }).fill(text);
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.getByRole("region", { name: "Comments" })).toContainText(text);
}

async function submitAs(page: Page, name: string) {
  await reviewCard(page).getByRole("button", { name: "Submit review" }).click();
  const dialog = page.getByRole("dialog", { name: "Submit your review?" });
  await expect(dialog).toBeVisible();
  // A guest who has commented already has a name (#634): the dialog shows it instead of asking.
  if (await dialog.getByLabel("Your name").count()) await dialog.getByLabel("Your name").fill(name);
  else await expect(dialog.getByText(`Sending as ${name}`)).toBeVisible();
  await dialog.getByRole("button", { name: "Submit review" }).click();
  await expect(page.getByText(`Review sent to the studio. ${name.endsWith(".") ? `Thanks, ${name}` : `Thanks, ${name}.`}`)).toBeVisible();
  return dialog;
}

test("two guests review a 2-track project; a new mix, also approved, and withdraw", async ({ page, browser }) => {
  test.slow(); // three browsers and two uploads in one story: past the default 30 s when workers share the machine
  const stamp = Date.now();
  const title = `Review ${stamp}`;
  const a = `Headlights ${stamp}`;
  const b = `Overpass ${stamp}`;
  await signIn(page, DEV);
  const projectPath = await newProject(page, title);
  await addTrack(page, projectPath, a);
  const trackB = await addTrack(page, projectPath, b);
  await page.goto(projectPath);
  const panel = await openShare(page);
  await createLinkIn(panel);
  const sharePath = new URL(await panel.getByLabel("Share link").inputValue()).pathname;
  await closeShare(page);

  // Guest 1: approve A, request changes on B. B needs a comment on B (#292, #637; the note doesn't count): with none,
  // Submit stops and the line under B turns red; a comment on B counts as it's posted (no reload); picks survive a reload.
  const g1 = await clientPage(browser);
  await g1.page.goto(sharePath);
  await g1.page.getByRole("button", { name: "Listen" }).click();
  await expect(sheet(g1.page)).toBeVisible();
  // Nothing picked and no note: Submit says what's missing (#631), and a pick clears it.
  const empty = reviewCard(g1.page).getByText("Approve or request changes on at least one track, or add an overall note.");
  await reviewCard(g1.page).getByRole("button", { name: "Submit review" }).click();
  await expect(empty).toBeVisible();
  await expect(g1.page.getByRole("dialog")).toHaveCount(0);
  await pick(g1.page, a, "Approve").click();
  await expect(empty).toHaveCount(0);
  await pick(g1.page, b, "Request changes").click();
  await expect(pick(g1.page, a, "Approve")).toHaveAttribute("aria-pressed", "true");
  await expect(reviewCard(g1.page).getByTestId("review-counts")).toHaveText("1 approve1 request changes0 not reviewed");
  const why = sheet(g1.page).getByRole("row", { name: `Why changes on ${b}` });
  await expect(why).toContainText(`Say what should change: leave a comment on ${b}`);
  // A note doesn't stand in for the comment (#637): Submit still stops, the line under B is red, the note isn't flagged.
  await reviewCard(g1.page).getByLabel(/Note to the studio/).fill("Nearly there.");
  await reviewCard(g1.page).getByRole("button", { name: "Submit review" }).click();
  await expect(g1.page.getByRole("dialog")).toHaveCount(0);
  await expect(why.locator("p")).toHaveClass(/text-danger/);
  // Focus moves to that line, so a keyboard or screen-reader user hears what's missing.
  await expect(why.locator("p")).toBeFocused();
  await expect(reviewCard(g1.page).getByLabel(/Note to the studio/)).not.toHaveAttribute("aria-invalid", "true");
  // Switching B to Approve takes the red away; back on Request changes, its hint starts grey again.
  await pick(g1.page, b, "Approve").click();
  await pick(g1.page, b, "Request changes").click();
  await expect(why.locator("p")).not.toHaveClass(/text-danger/);
  // A track from the sheet moves like the player's Next (#626): A plays, B opens and plays on, the page stays put.
  await g1.page.getByTestId("play-pause").click();
  await expect.poll(() => g1.page.locator("audio").evaluate((el: HTMLAudioElement) => !el.paused)).toBe(true);
  await row(g1.page, b).scrollIntoViewIfNeeded();
  const scrolled = await g1.page.evaluate(() => window.scrollY);
  expect(scrolled).toBeGreaterThan(0);
  await row(g1.page, b).getByRole("link", { name: b }).click();
  await expect(row(g1.page, b)).toHaveAttribute("aria-current", "true");
  await expect(g1.page.getByRole("heading", { name: new RegExp(b) })).toBeVisible();
  await expect.poll(() => g1.page.locator("audio").evaluate((el: HTMLAudioElement) => !el.paused), { timeout: 10_000 }).toBe(true);
  expect(Math.abs((await g1.page.evaluate(() => window.scrollY)) - scrolled)).toBeLessThan(50);
  await g1.page.getByTestId("play-pause").click();
  // On B itself, Submit never focuses the comment box: no comment draft starts (#626).
  await reviewCard(g1.page).getByRole("button", { name: "Submit review" }).click();
  await expect(g1.page.getByRole("dialog")).toHaveCount(0);
  await expect(g1.page.getByTestId("draft-time")).toHaveCount(0);
  await comment(g1.page, "Vocal buried in the chorus.", "J.M.");
  await expect(why).toContainText("1 comment from you on this mix say what should change.");
  await g1.page.reload();
  await expect(pick(g1.page, b, "Request changes")).toHaveAttribute("aria-pressed", "true");
  await expect(why).toContainText("1 comment from you");
  await reviewCard(g1.page).getByLabel(/Note to the studio/).fill("Nearly there. Finals by Friday?");
  const d1 = await submitAs(g1.page, "J.M.");
  await expect(d1).toBeHidden();
  await expect(row(g1.page, a)).toContainText("Approved");
  await expect(row(g1.page, b)).toContainText("Changes requested");

  // The studio sees status, the count and the note.
  await page.goto(projectPath);
  await expect(page.getByText("1 of 2 approved")).toBeVisible();
  await expect(sheet(page).getByRole("row", { name: a, exact: true }).getByTestId("track-status")).toContainText("Approved");
  await expect(sheet(page).getByRole("row", { name: b, exact: true }).getByTestId("track-status")).toContainText("Changes requested");
  // The overall note is the sheet's last row (#290).
  const notes = page.getByRole("region", { name: "Review notes" });
  await expect(notes).toContainText("J.M.");
  await expect(notes).toContainText("Nearly there. Finals by Friday?");
  await expect(notes.getByText("Earlier reviews")).toHaveCount(0);
  // Under B: who asked, and a link to the open comments that say what (#292). The line under B's title counts them (#621).
  const rowB = sheet(page).getByRole("row", { name: b, exact: true });
  await expect(rowB).toContainText("1 open");
  await expect(sheet(page).getByRole("row", { name: a, exact: true })).not.toContainText("open");
  const requestsB = sheet(page).getByRole("row", { name: `Change requests on ${b}` });
  await expect(requestsB).toHaveText("J.M. asked for changes in 1 open comment on v1.");
  await expect(requestsB.getByRole("link", { name: "1 open comment" })).toHaveAttribute(
    "href",
    new RegExp(`^/projects/[0-9a-f-]{36}\\?track=${trackB}#comments$`),
  );
  await requestsB.getByRole("link", { name: "1 open comment" }).click();
  await expect(rowB).toHaveAttribute("aria-current", "true");
  const studioComments = page.getByRole("region", { name: "Comments" });
  await expect(studioComments).toContainText("Vocal buried in the chorus.");
  // Resolving it updates the count and the line in place (no page refresh).
  await studioComments.getByRole("button", { name: "Resolve" }).click();
  await expect(rowB).not.toContainText("1 open");
  await expect(requestsB).toHaveText("J.M. asked for changes on v1, and no comments are open. Ask what should change.");
  await page.goto(projectPath);

  // A new mix of B puts it back in review.
  await adminAddVersion(DEV, trackB, 2);
  await page.reload();
  await expect(sheet(page).getByRole("row", { name: b, exact: true }).getByTestId("track-status")).toHaveText("In review");
  // The open-comment count and the change requests follow Make current, which refreshes the page (ADR 0022, #395): a studio comment
  // on v2, then v1 made current (its one comment is resolved, and J.M.'s request was on v1), then v2 again.
  // (Posted straight to the database: v2 here has no audio file, so the player never finishes loading it.)
  adminSql(
    `insert into public.comments (track_id, version_id, at_ms, body, author_user_id, author_name)
     select id, current_version_id, 0, 'Check the bass on v2.', created_by, 'R.G.' from public.tracks where id = '${trackB}'`,
  );
  await rowB.getByRole("link", { name: b }).click();
  await expect(rowB).toHaveAttribute("aria-current", "true");
  await expect(rowB).toContainText("1 open");
  await page.getByRole("button", { name: /^Mix version/ }).click();
  await page.getByRole("listbox", { name: "Mix version" }).getByRole("option", { name: /^v1\b/ }).click();
  await page.getByRole("button", { name: "Make v1 current" }).click();
  // Cells: Move handle, number, title (with "v1 · 0:02 · 2 versions · 1 open comment" under it, #621), status, actions.
  // The count is v1's at once (#395): none open.
  const titleB = rowB.getByRole("cell").nth(2);
  await expect(titleB).toContainText("v1 · ");
  await expect(titleB).not.toContainText("open comment");
  await expect(requestsB).toHaveText("J.M. asked for changes on v1, and no comments are open. Ask what should change.");
  await page.getByRole("button", { name: /^Mix version/ }).click();
  await page.getByRole("listbox", { name: "Mix version" }).getByRole("option", { name: /^v2\b/ }).click();
  await page.getByRole("button", { name: "Make v2 current" }).click();
  await expect(titleB).toContainText("v2 · ");
  await expect(titleB).toContainText("1 open comment");
  await expect(requestsB).toHaveCount(0);

  // Guest 2: Approve all. A is already approved, so theirs is "also approved".
  const g2 = await clientPage(browser);
  await g2.page.goto(sharePath);
  await g2.page.getByRole("button", { name: "Listen" }).click();
  await expect(row(g2.page, a)).toContainText("Approved by J.M.");
  await sheet(g2.page).getByRole("button", { name: "Approve all" }).click();
  await expect(pick(g2.page, b, "Approve")).toHaveAttribute("aria-pressed", "true");
  await reviewCard(g2.page).getByRole("button", { name: "Submit review" }).click();
  const d2 = g2.page.getByRole("dialog", { name: "Submit your review?" });
  await expect(d2).toContainText("Approve 2.");
  await expect(d2).toContainText("Already approved by J.M. Yours is recorded as also approved.");
  await d2.getByRole("button", { name: "Back" }).click();
  await submitAs(g2.page, "K.");
  await expect(row(g2.page, a)).toContainText("J.M. · also K.");
  await expect(row(g2.page, b)).toContainText("Approved");

  // K. left no note: the latest row says so, and J.M.'s note moves to Earlier reviews instead of disappearing (#290).
  await page.goto(projectPath);
  await expect(notes).toContainText("K.");
  await expect(notes).toContainText("No note");
  const earlier = notes.getByRole("list", { name: "Earlier reviews" });
  await expect(earlier).toBeHidden();
  await notes.getByText("Earlier reviews").click();
  await expect(earlier).toContainText("J.M.");
  await expect(earlier).toContainText("Nearly there. Finals by Friday?");
  await expect(earlier).toContainText(`Changes requested on ${b}`);

  await page.goto("/projects");
  await expect(page.getByRole("row", { name: title })).toContainText("Approved");

  // Guest 1 withdraws their approval of A: K.'s takes over, so A stays approved.
  await g1.page.reload();
  await expect(row(g1.page, a)).toContainText("Approved by J.M. · also K.");
  // Back on the sheet, A (their own approval stands) has no toggle and Approve all skips it. Approve all turns B's
  // Request changes into Approve; Undo puts it back. B's comment was on v1, so on v2 there's none from them yet.
  await expect(row(g1.page, a)).toContainText("You approved this mix");
  await expect(pick(g1.page, a, "Approve")).toHaveCount(0);
  await pick(g1.page, b, "Request changes").click();
  await expect(sheet(g1.page).getByRole("row", { name: `Why changes on ${b}` })).toContainText("Say what should change");
  await sheet(g1.page).getByRole("button", { name: "Approve all" }).click();
  await expect(reviewCard(g1.page).getByTestId("review-counts")).toHaveText("1 approve0 not reviewed");
  await expect(sheet(g1.page).getByText("All approved")).toBeVisible();
  await sheet(g1.page).getByRole("button", { name: "Undo" }).click();
  await expect(pick(g1.page, b, "Request changes")).toHaveAttribute("aria-pressed", "true");
  await expect(sheet(g1.page).getByRole("button", { name: "Approve all" })).toBeEnabled();
  await row(g1.page, a).getByRole("button", { name: "Withdraw mine" }).click();
  await expect(row(g1.page, a)).toContainText("Approved by K.");
  await expect(row(g1.page, a).getByRole("button", { name: "Withdraw mine" })).toHaveCount(0);
  await page.goto(projectPath);
  await expect(page.getByText("2 of 2 approved")).toBeVisible();
  await g1.ctx.close();
  await g2.ctx.close();
});

test("a single shows the overall note above its player, without change requests (#290)", async ({ page, browser }) => {
  const stamp = Date.now();
  const title = `Single ${stamp}`;
  await signIn(page, DEV);
  const projectPath = await newProject(page, title);
  await addTrack(page, projectPath, title);
  await page.goto(projectPath);
  const panel = await openShare(page);
  await createLinkIn(panel);
  const sharePath = new URL(await panel.getByLabel("Share link").inputValue()).pathname;
  await closeShare(page);

  const g = await clientPage(browser);
  await g.page.goto(sharePath);
  await g.page.getByRole("button", { name: "Listen" }).click();
  await g.page.getByRole("group", { name: `Your review of ${title}` }).getByRole("button", { name: "Approve", exact: true }).click();
  await reviewCard(g.page).getByLabel(/Note to the studio/).fill("Perfect, send the master.");
  await submitAs(g.page, "J.M.");
  await g.ctx.close();

  await page.goto(projectPath);
  await expect(page.getByRole("table", { name: "Tracks" })).toHaveCount(0);
  const notes = page.getByRole("region", { name: "Review notes" });
  await expect(notes).toContainText("J.M.");
  await expect(notes).toContainText("Perfect, send the master.");
  await expect(page.getByLabel("Change requests")).toHaveCount(0);
  // Above the player: the notes come before the Mix card (the page's <audio> sits at the top of the page, #432).
  const above = await page.evaluate(() => {
    const n = document.querySelector('[aria-label="Review notes"]');
    const a = document.querySelector('[aria-label="Mix"]');
    return !!n && !!a && !!(n.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  expect(above).toBe(true);
});

test("a guest has one name, asked once: comments and the review always share it (#513, #634)", async ({ page, browser }) => {
  const stamp = Date.now();
  const title = `Name once ${stamp}`;
  await signIn(page, DEV);
  const projectPath = await newProject(page, title);
  await addTrack(page, projectPath, title);
  await page.goto(projectPath);
  const panel = await openShare(page);
  await createLinkIn(panel);
  const sharePath = new URL(await panel.getByLabel("Share link").inputValue()).pathname;
  await closeShare(page);
  const approve = (p: Page) =>
    p.getByRole("group", { name: `Your review of ${title}` }).getByRole("button", { name: "Approve", exact: true });

  // A comment with no name says why it wasn't posted, and posts once there is one.
  const g1 = await clientPage(browser);
  await g1.page.goto(sharePath);
  await g1.page.getByRole("button", { name: "Listen" }).click();
  const box = g1.page.getByLabel("Comment", { exact: true });
  await box.focus();
  await box.fill("Vocal sits nicely.");
  await g1.page.getByRole("button", { name: "Post comment" }).click();
  await expect(g1.page.getByText("Enter your name to post.")).toBeVisible();
  await expect(g1.page.getByLabel("Your name (required)")).toBeFocused();
  await g1.page.getByLabel("Your name (required)").fill("A.B.");
  await g1.page.getByRole("button", { name: "Post comment" }).click();
  await expect(g1.page.getByRole("region", { name: "Comments" })).toContainText("Vocal sits nicely.");
  await expect(g1.page.getByText("Enter your name to post.")).toHaveCount(0);

  // Then the review, with no reload between: it goes out under the comment's name, with no field to change it.
  await approve(g1.page).click();
  await reviewCard(g1.page).getByRole("button", { name: "Submit review" }).click();
  const dialog = g1.page.getByRole("dialog", { name: "Submit your review?" });
  await expect(dialog.getByText("Sending as A.B.")).toBeVisible();
  await expect(dialog.getByLabel("Your name")).toHaveCount(0);
  // Tamper: the review sent under another name (a hand-made Server Action call) still goes out under the saved one.
  // submitReview(projectId, input): the input is the second argument, which tamperAction doesn't reach.
  await g1.page.route("**/*", async (route) => {
    const req = route.request();
    if (req.method() !== "POST" || !req.headers()["next-action"]) return route.fallback();
    let args: unknown;
    try {
      args = JSON.parse(req.postData() ?? "");
    } catch {
      return route.fallback();
    }
    if (!Array.isArray(args) || typeof args[1]?.name !== "string") return route.fallback();
    return route.continue({ postData: JSON.stringify([args[0], { ...args[1], name: "X.Y." }]) });
  });
  await dialog.getByRole("button", { name: "Submit review" }).click();
  await expect(g1.page.getByText("Review sent to the studio. Thanks, A.B.")).toBeVisible();
  await g1.page.unrouteAll();
  await g1.page.reload(); // the review's status, as the server saved it
  await expect(g1.page.getByText("A.B.", { exact: true }).first()).toBeVisible();
  await expect(g1.page.getByText("X.Y.")).toHaveCount(0);
  // …and the comment box has no way to change it either.
  await box.focus();
  await expect(g1.page.getByText("Posting as A.B.")).toBeVisible();
  await expect(g1.page.getByRole("button", { name: "Change name" })).toHaveCount(0);
  await g1.ctx.close();

  // Review first, then comment: the comment box posts as the review's name without asking.
  const g2 = await clientPage(browser);
  await g2.page.goto(sharePath);
  await g2.page.getByRole("button", { name: "Listen" }).click();
  await approve(g2.page).click();
  // A name of only spaces says why, like the comment box.
  await reviewCard(g2.page).getByRole("button", { name: "Submit review" }).click();
  const d2 = g2.page.getByRole("dialog", { name: "Submit your review?" });
  await d2.getByLabel("Your name").fill("   ");
  await d2.getByRole("button", { name: "Submit review" }).click();
  await expect(d2.getByText("Enter your name to send your review.")).toBeVisible();
  await d2.getByRole("button", { name: "Back" }).click();
  await submitAs(g2.page, "C.D.");
  await g2.page.getByLabel("Comment", { exact: true }).focus();
  await expect(g2.page.getByText("Posting as C.D.")).toBeVisible();
  await expect(g2.page.getByLabel("Your name")).toHaveCount(0);
  // Tamper: a comment sent under another name (a hand-made Server Action call) still goes out under the saved one.
  await tamperAction(g2.page, (a) => a.body === "Other name", (a) => ({ ...a, authorName: "X.Y." }));
  await g2.page.getByLabel("Comment", { exact: true }).fill("Other name");
  await g2.page.getByRole("button", { name: "Post comment" }).click();
  const posted = g2.page.getByRole("region", { name: "Comments" }).getByRole("listitem").filter({ hasText: "Other name" });
  await expect(posted).toContainText("C.D.");
  await expect(posted).not.toContainText("X.Y.");
  await g2.ctx.close();
});

test("tamper: a guest can't submit a review for a track they have no grant on", async ({ page, browser }) => {
  const shared = await adminCreateTrack(DEV, `Shared review ${Date.now()}`);
  const outside = await adminCreateTrack(DEV, `Outside review ${Date.now()}`);
  await signIn(page, DEV);
  await page.goto(`/projects/${shared.project_id}`);
  const panel = await openShare(page);
  await createLinkIn(panel);
  const sharePath = new URL(await panel.getByLabel("Share link").inputValue()).pathname;
  await closeShare(page);
  await adminAddVersion(DEV, shared.id, 1);
  await adminAddVersion(DEV, outside.id, 1);

  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/review\//);
  const token = decodeSession(await ctx.cookies())?.access_token;
  const { auth, anon } = publicAuth();
  const rest = auth.replace(/\/auth\/v1$/, "/rest/v1");
  const headers = { apikey: anon, Authorization: `Bearer ${token}`, "content-type": "application/json" };
  const submit = (projectId: string, trackId: string) =>
    fetch(`${rest}/rpc/submit_review`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        p_project_id: projectId,
        p_verdicts: [{ track_id: trackId, version_id: crypto.randomUUID(), verdict: "approve" }],
        p_note: "",
        p_display_name: "Mallory",
      }),
    });
  // Through their own project, and through the outside project directly: both refused before any version check.
  const viaShared = await submit(shared.project_id, outside.id);
  expect(viaShared.status).toBe(403);
  expect(((await viaShared.json()) as { code: string }).code).toBe("42501");
  const direct = await submit(outside.project_id, outside.id);
  expect(direct.status).toBe(403);
  // Positive control: the same session reaches submit_review on its own project (a bad version is stale, not denied).
  const own = await submit(shared.project_id, shared.id);
  expect(((await own.json()) as { code: string }).code).toBe("MX409");
  await ctx.close();
});

test("tamper: Request changes needs the caller's comment on that version; the note doesn't count (#292, #637)", async ({ page, browser }) => {
  const shared = await adminCreateTrack(DEV, `Reason review ${Date.now()}`);
  await signIn(page, DEV);
  await page.goto(`/projects/${shared.project_id}`);
  const panel = await openShare(page);
  await createLinkIn(panel);
  const sharePath = new URL(await panel.getByLabel("Share link").inputValue()).pathname;
  await closeShare(page);
  await adminAddVersion(DEV, shared.id, 1);

  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/review\//);
  const token = decodeSession(await ctx.cookies())?.access_token;
  const { auth, anon } = publicAuth();
  const rest = auth.replace(/\/auth\/v1$/, "/rest/v1");
  const headers = { apikey: anon, Authorization: `Bearer ${token}`, "content-type": "application/json" };
  const [{ current_version_id: versionId }] = (await (
    await fetch(`${rest}/tracks?select=current_version_id&id=eq.${shared.id}`, { headers })
  ).json()) as { current_version_id: string }[];
  const submit = (note: string) =>
    fetch(`${rest}/rpc/submit_review`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        p_project_id: shared.project_id,
        p_verdicts: [{ track_id: shared.id, version_id: versionId, verdict: "request_changes", note: "a track note is ignored" }],
        p_note: note,
        p_display_name: "Mallory",
      }),
    });
  // Straight to the database, past the sheet: no comment and no note is refused (a track note in the verdict doesn't count).
  const bare = await submit("");
  expect(bare.status).toBe(400);
  expect(((await bare.json()) as { code: string; details: string }).details).toBe(shared.id);
  // An overall note doesn't stand in for the comment (#637).
  expect((await submit("Too dark")).status).toBe(400);
  // With the caller's own comment, it's accepted.
  const posted = await fetch(`${rest}/comments`, {
    method: "POST",
    headers: { ...headers, Prefer: "return=minimal" },
    body: JSON.stringify({ track_id: shared.id, version_id: versionId, at_ms: null, body: "Too dark", author_name: "Mallory" }),
  });
  expect(posted.status).toBe(201);
  expect((await submit("")).status).toBe(200);
  await ctx.close();
});

test("past one API page of comments, all load and the reviewer's own still counts (#292)", async ({ page, browser }) => {
  const title = `Many comments ${Date.now()}`;
  const shared = await adminCreateTrack(DEV, title);
  await signIn(page, DEV);
  await page.goto(`/projects/${shared.project_id}`);
  const panel = await openShare(page);
  await createLinkIn(panel);
  const sharePath = new URL(await panel.getByLabel("Share link").inputValue()).pathname;
  await closeShare(page);
  await adminAddVersion(DEV, shared.id, 1);
  // 1000 studio comments at 0:00 (PostgREST's max_rows): a page's worth, all ahead of the guest's.
  adminSql(
    `insert into public.comments (track_id, version_id, at_ms, body, author_user_id, author_name)
     select s.id, s.current_version_id, 0, 'Studio note ' || g, s.created_by, 'R.G.'
     from public.tracks s, generate_series(1, 1000) g where s.id = '${shared.id}'`,
  );

  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/review\//);
  const comments = client.getByRole("region", { name: "Comments" });
  await expect(comments.getByRole("button", { name: /^This version / })).toHaveText("This version 1000");
  await comment(client, "Last one, from me.", "J.M.");
  // After a reload, the guest's comment is row 1001: it loads, and Request changes counts it.
  await client.reload();
  await expect(comments.getByRole("button", { name: /^This version / })).toHaveText("This version 1001");
  await expect(comments).toContainText("Last one, from me.");
  await reviewCard(client).getByRole("group", { name: `Your review of ${title}` }).getByRole("button", { name: "Request changes", exact: true }).click();
  await expect(reviewCard(client)).toContainText("1 comment from you on this mix say what should change.");
  await ctx.close();
});
