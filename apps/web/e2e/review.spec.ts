import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { clientPage, wav, openShare, closeShare, createLinkIn } from "./share";
import { addTrack as addTrackOnPage, newProject, trackIdOf } from "./projects";
import { adminAddVersion, adminCreateTrack, adminSql, decodeSession, publicAuth, tamperAction } from "./tamper";
import { DEV } from "./users";
import { heardPlaying } from "./heard";

// Submit a review (#93, ADR 0020; where you listen since #624, #539 B): the open track's verdict in the player, sent
// once from the bar. Comments say what should change (#292): Request changes needs the reviewer's comment on that mix
// (#637). One approval counts per track version; a new mix puts a track back in review; withdraw promotes the next one.

const sheet = (page: Page) => page.getByRole("table", { name: "Tracks" });
const row = (page: Page, title: string) => sheet(page).getByRole("row", { name: title, exact: true });
/** The open track's verdict row in the player (#624). */
const verdictRow = (page: Page, title: string) => page.getByTestId("verdict").filter({ hasText: `Your review of ${title}` });
const pick = (page: Page, title: string, verdict: "Approve" | "Request changes") =>
  verdictRow(page, title).getByRole("group", { name: `Your review of ${title}` }).getByRole("button", { name: verdict, exact: true });
/** The bar along the bottom (#624). */
const bar = (page: Page) => page.getByRole("region", { name: "Your review", exact: true });
const sendDialog = (page: Page) => page.getByRole("dialog", { name: "Send your review?" });

async function addTrack(page: Page, projectPath: string, title: string) {
  await page.goto(projectPath);
  await addTrackOnPage(page, title, { name: `${title}.wav`, mimeType: "audio/wav", buffer: wav(4) });
  return trackIdOf(page.url());
}

/** Posts a comment at the playhead on the open track, as a guest who may not have given a name yet. */
async function comment(page: Page, text: string, name: string) {
  await page.getByLabel("Comment", { exact: true }).focus();
  // The comment form's own: a send dialog that just closed keeps its "Your name" in the page for a moment (#874).
  const nameField = page.getByRole("region", { name: "Mix", exact: true }).getByLabel("Your name");
  if (await nameField.count()) await nameField.fill(name);
  await page.getByLabel("Comment", { exact: true }).fill(text);
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.getByRole("region", { name: "Comments" })).toContainText(text);
}

async function submitAs(page: Page, name: string) {
  await bar(page).getByRole("button", { name: "Submit review" }).click();
  const dialog = sendDialog(page);
  await expect(dialog).toBeVisible();
  // A guest who has commented already has a name (#634): the dialog shows it instead of asking.
  if (await dialog.getByLabel("Your name").count()) await dialog.getByLabel("Your name").fill(name);
  else await expect(dialog.getByText(`Sending as ${name}`)).toBeVisible();
  await dialog.getByRole("button", { name: "Send review" }).click();
  await expect(bar(page).getByText("Review sent")).toBeVisible();
  await expect(bar(page).getByTestId("review-sent")).toContainText(`as ${name}`);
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

  // Guest 1: approve A, request changes on B. B needs a comment on B (#292, #637; the note doesn't count).
  const g1 = await clientPage(browser);
  await g1.page.goto(sharePath);
  await g1.page.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(sheet(g1.page)).toBeVisible();
  await expect(bar(g1.page).getByTestId("review-counts")).toHaveText("2 to goApprove all");
  // Nothing picked and no note: Send says what's missing (#631), beside the note.
  await bar(g1.page).getByRole("button", { name: "Submit review" }).click();
  await expect(sendDialog(g1.page)).toContainText("Just your note, no tracks reviewed.");
  await sendDialog(g1.page).getByRole("button", { name: "Send review" }).click();
  await expect(sendDialog(g1.page).getByText("Approve or request changes on at least one track, or add an overall note.")).toBeVisible();
  await sendDialog(g1.page).getByRole("button", { name: "Back" }).click();
  await expect(sendDialog(g1.page)).toBeHidden();
  // A's verdict is in the player; the sheet shows it as a tag.
  await pick(g1.page, a, "Approve").click();
  await expect(pick(g1.page, a, "Approve")).toHaveAttribute("aria-pressed", "true");
  await expect(row(g1.page, a).getByTestId("sheet-status")).toHaveText("Approve");
  await expect(bar(g1.page).getByTestId("review-counts")).toContainText("1 approve1 to go");
  // A track from the sheet moves like the player's Next (#626): A plays, B opens and plays on, the page stays put.
  await g1.page.getByTestId("play-pause").click();
  await expect.poll(() => heardPlaying(g1.page)).toBe(true);
  await row(g1.page, b).scrollIntoViewIfNeeded();
  const scrolled = await g1.page.evaluate(() => window.scrollY);
  expect(scrolled).toBeGreaterThan(0);
  await row(g1.page, b).getByRole("link", { name: b }).click();
  await expect(row(g1.page, b)).toHaveAttribute("aria-current", "true");
  await expect(g1.page.getByRole("heading", { name: new RegExp(b) })).toBeVisible();
  await expect.poll(() => heardPlaying(g1.page), { timeout: 10_000 }).toBe(true);
  expect(Math.abs((await g1.page.evaluate(() => window.scrollY)) - scrolled)).toBeLessThan(50);
  await g1.page.getByTestId("play-pause").click();
  // Request changes with no comment yet opens the comment box right there (review C6).
  await pick(g1.page, b, "Request changes").click();
  await expect(g1.page.getByLabel("Comment", { exact: true })).toBeFocused();
  await expect(verdictRow(g1.page, b).getByTestId("verdict-reason")).toHaveText(
    "Say what should change in a comment below. It can be for the whole mix.",
  );
  await g1.page.keyboard.press("Escape");
  await expect(g1.page.getByTestId("draft-time")).toHaveCount(0);
  await expect(bar(g1.page).getByTestId("review-counts")).toContainText("1 approve1 request changes0 to go");
  // The dialog names each track and version the name goes on (RG's check). A note doesn't stand in for the comment
  // (#637): Send stops, B's line turns red and takes focus, and no comment draft opens (#626).
  await bar(g1.page).getByRole("button", { name: "Submit review" }).click();
  const d1 = sendDialog(g1.page);
  const verdicts = d1.getByRole("list", { name: "Verdicts" });
  await expect(verdicts.getByRole("listitem").nth(0)).toContainText(`01${a} v1Approve`);
  await expect(verdicts.getByRole("listitem").nth(1)).toContainText(`02${b} v1Request changes`);
  await d1.getByLabel(/Note to the studio/).fill("Nearly there.");
  await d1.getByRole("button", { name: "Send review" }).click();
  const gap = verdicts.getByText(`Say what should change: leave a comment on ${b}`);
  await expect(gap).toHaveClass(/text-danger/);
  await expect(gap).toBeFocused();
  await expect(d1.getByLabel(/Note to the studio/)).not.toHaveAttribute("aria-invalid", "true");
  await expect(g1.page.getByTestId("draft-time")).toHaveCount(0);
  // "Comment now" goes back to the comment box under B's player.
  await d1.getByRole("button", { name: "Comment now" }).click();
  await expect(d1).toBeHidden();
  await expect(g1.page.getByLabel("Comment", { exact: true })).toBeFocused();
  await comment(g1.page, "Vocal buried in the chorus.", "J.M.");
  await expect(verdictRow(g1.page, b).getByTestId("verdict-reason")).toHaveText("1 comment from you on this mix says what should change.");
  // Said under the box, where it was typed (#539 finding 2).
  await expect(g1.page.getByTestId("posted-line")).toContainText(/^Posted at 0:0\d\./);
  // Picks and the note survive a reload.
  await g1.page.reload();
  await expect(pick(g1.page, b, "Request changes")).toHaveAttribute("aria-pressed", "true");
  await bar(g1.page).getByRole("button", { name: "Submit review" }).click();
  await expect(d1.getByLabel(/Note to the studio/)).toHaveValue("Nearly there.");
  await d1.getByLabel(/Note to the studio/).fill("Nearly there. Finals by Friday?");
  await d1.getByRole("button", { name: "Back" }).click();
  await submitAs(g1.page, "J.M.");
  await expect(d1).toBeHidden();
  await expect(row(g1.page, a)).toContainText("Approved");
  await expect(row(g1.page, b)).toContainText("Changes requested");
  await expect(verdictRow(g1.page, b).getByTestId("my-verdict")).toContainText("Changes requested");
  // One state after sending, the same on reload (review C3).
  await g1.page.reload();
  await expect(bar(g1.page).getByText("Review sent")).toBeVisible();
  await expect(bar(g1.page).getByTestId("review-sent")).toContainText("as J.M.");
  await expect(bar(g1.page).getByRole("button", { name: "Submit review" })).toHaveCount(0);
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
  // Resolved is not "no comments" (#773): the next step is a new version.
  await expect(requestsB).toHaveText("J.M. asked for changes on v1. The comment is resolved: upload a new version when it’s ready.");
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
  await expect(requestsB).toHaveText("J.M. asked for changes on v1. The comment is resolved: upload a new version when it’s ready.");
  await page.getByRole("button", { name: /^Mix version/ }).click();
  await page.getByRole("listbox", { name: "Mix version" }).getByRole("option", { name: /^v2\b/ }).click();
  await page.getByRole("button", { name: "Make v2 current" }).click();
  await expect(titleB).toContainText("v2 · ");
  await expect(titleB).toContainText("1 open comment");
  await expect(requestsB).toHaveCount(0);

  // Guest 2: Approve all, in the bar. A is already approved, so theirs is "also approved".
  const g2 = await clientPage(browser);
  await g2.page.goto(sharePath);
  await g2.page.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(row(g2.page, a)).toContainText("ApprovedJ.M.");
  await bar(g2.page).getByRole("button", { name: "Approve all" }).click();
  await expect(pick(g2.page, a, "Approve")).toHaveAttribute("aria-pressed", "true");
  await expect(row(g2.page, b).getByTestId("sheet-status")).toHaveText("Approve");
  await bar(g2.page).getByRole("button", { name: "Submit review" }).click();
  const d2 = sendDialog(g2.page);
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

  // Guest 1 withdraws their approval of A: K.'s takes over, so A stays approved. Withdrawing lives in Change (review C4).
  await g1.page.reload();
  await row(g1.page, a).getByRole("link", { name: a }).click();
  await expect(row(g1.page, a)).toContainText("J.M. · also K.");
  await expect(verdictRow(g1.page, a).getByRole("button", { name: "Withdraw" })).toHaveCount(0);
  // B's v2 waits for them, so the bar leads there and Change is beside what they sent (#927).
  await expect(bar(g1.page).getByRole("link", { name: `Go to ${b}` })).toBeVisible();
  await verdictRow(g1.page, a).getByRole("button", { name: "Change" }).click();
  // A (their own approval stands) has no toggle and Approve all skips it. B's comment was on v1, so B is to go on v2.
  await expect(verdictRow(g1.page, a)).toContainText("Approvedyou");
  await expect(pick(g1.page, a, "Approve")).toHaveCount(0);
  // Approve all turns B's Request changes into Approve; Undo puts it back.
  await row(g1.page, b).getByRole("link", { name: b }).click();
  await pick(g1.page, b, "Request changes").click();
  await g1.page.keyboard.press("Escape");
  await bar(g1.page).getByRole("button", { name: "Approve all" }).click();
  await expect(bar(g1.page).getByTestId("review-counts")).toContainText("1 approve0 to go");
  await expect(bar(g1.page).getByText("All approved")).toBeVisible();
  // Cancel stays while the draft holds picks (#774): it would drop them and go back to the sent review.
  await expect(bar(g1.page).getByRole("button", { name: "Cancel" })).toBeVisible();
  await bar(g1.page).getByRole("button", { name: "Undo" }).click();
  await expect(pick(g1.page, b, "Request changes")).toHaveAttribute("aria-pressed", "true");
  await expect(row(g1.page, b).getByTestId("sheet-status")).toHaveText("Request changes");
  await expect(bar(g1.page).getByRole("button", { name: "Approve all" })).toBeEnabled();
  await pick(g1.page, b, "Request changes").click();
  await expect(bar(g1.page).getByTestId("review-counts")).toContainText("1 to go");
  // Cancel drops a draft with picks and goes back to the sent review (#774), with B's new mix still waiting (#927).
  await pick(g1.page, b, "Approve").click();
  await bar(g1.page).getByRole("button", { name: "Cancel" }).click();
  await expect(bar(g1.page)).toContainText("1 new mix to review");
  await expect(pick(g1.page, b, "Approve")).toHaveAttribute("aria-pressed", "false");
  await row(g1.page, a).getByRole("link", { name: a }).click();
  await verdictRow(g1.page, a).getByRole("button", { name: "Change" }).click();
  // Withdraw asks first (#774): Keep it changes nothing.
  await verdictRow(g1.page, a).getByRole("button", { name: "Withdraw" }).click();
  const withdrawDialog = g1.page.getByRole("dialog", { name: new RegExp(`^Withdraw your approval of ${a} v\\d+\\?$`) });
  await withdrawDialog.getByRole("button", { name: "Keep it" }).click();
  await expect(withdrawDialog).toBeHidden();
  await expect(verdictRow(g1.page, a)).toContainText("Approvedyou");
  await verdictRow(g1.page, a).getByRole("button", { name: "Withdraw" }).click();
  await withdrawDialog.getByRole("button", { name: "Withdraw approval" }).click();
  await expect(row(g1.page, a)).toContainText("ApprovedK.");
  await expect(verdictRow(g1.page, a).getByRole("button", { name: "Withdraw" })).toHaveCount(0);
  await page.goto(projectPath);
  await expect(page.getByTestId("stage-line")).toHaveText("ApprovedYour turn: release the files.");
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
  await g.page.getByRole("button", { name: "Listen", exact: true }).click();
  await g.page.getByRole("group", { name: `Your review of ${title}` }).getByRole("button", { name: "Approve", exact: true }).click();
  await bar(g.page).getByRole("button", { name: "Submit review" }).click();
  // A single's dialog has no track number (#539 finding 7).
  await expect(sendDialog(g.page).getByRole("list", { name: "Verdicts" })).toHaveText(`${title} v1Approve`);
  await sendDialog(g.page).getByLabel(/Note to the studio/).fill("Perfect, send the master.");
  await sendDialog(g.page).getByRole("button", { name: "Back" }).click();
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
  await g1.page.getByRole("button", { name: "Listen", exact: true }).click();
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
  await bar(g1.page).getByRole("button", { name: "Submit review" }).click();
  const dialog = sendDialog(g1.page);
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
  await dialog.getByRole("button", { name: "Send review" }).click();
  await expect(bar(g1.page).getByTestId("review-sent")).toContainText("as A.B.");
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
  await g2.page.getByRole("button", { name: "Listen", exact: true }).click();
  await approve(g2.page).click();
  // A name of only spaces says why, like the comment box.
  await bar(g2.page).getByRole("button", { name: "Submit review" }).click();
  const d2 = sendDialog(g2.page);
  await d2.getByLabel("Your name").fill("   ");
  await d2.getByRole("button", { name: "Send review" }).click();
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
  await client.getByRole("button", { name: "Listen", exact: true }).click();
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
  await client.getByRole("button", { name: "Listen", exact: true }).click();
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
  test.slow(); // two browsers and 1000 comments: 28 s on a busy machine (#979)
  const title = `Many comments ${Date.now()}`;
  const shared = await adminCreateTrack(DEV, title);
  await signIn(page, DEV);
  await page.goto(`/projects/${shared.project_id}`);
  const panel = await openShare(page);
  await createLinkIn(panel);
  const sharePath = new URL(await panel.getByLabel("Share link").inputValue()).pathname;
  await closeShare(page);
  await adminAddVersion(DEV, shared.id, 1);

  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);
  // Posted before the 1000 below: posting renders the whole list again, too slow with 1000 on a busy machine (#979).
  await comment(client, "Last one, from me.", "J.M.");
  // 1000 older studio comments at 0:00 (PostgREST's max_rows): a page's worth, all ahead of the guest's.
  adminSql(
    `insert into public.comments (track_id, version_id, at_ms, body, author_user_id, author_name, created_at)
     select s.id, s.current_version_id, 0, 'Studio note ' || g, s.created_by, 'R.G.', now() - interval '1 hour'
     from public.tracks s, generate_series(1, 1000) g where s.id = '${shared.id}'`,
  );
  await client.reload();
  const comments = client.getByRole("region", { name: "Comments" });
  // One version and nothing resolved, so no view switch (#700): count the rows themselves.
  const rows = comments.locator("[data-comment-id]");
  // The guest's comment is row 1001: it loads, and Request changes counts it.
  await expect(rows).toHaveCount(1001);
  await expect(rows.last()).toContainText("Last one, from me.");
  await pick(client, title, "Request changes").click();
  await expect(verdictRow(client, title)).toContainText("1 comment from you on this mix says what should change.");
  await ctx.close();
});

test("Request changes while an older version plays opens the comment box on the current one (#624)", async ({ page, browser }) => {
  const title = `Older version ${Date.now()}`;
  const shared = await adminCreateTrack(DEV, title);
  await signIn(page, DEV);
  await page.goto(`/projects/${shared.project_id}`);
  const panel = await openShare(page);
  await createLinkIn(panel);
  const sharePath = new URL(await panel.getByLabel("Share link").inputValue()).pathname;
  await closeShare(page);
  await adminAddVersion(DEV, shared.id, 1);
  await adminAddVersion(DEV, shared.id, 2);

  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);
  // On v1 (a link with ?v=1): the verdict is still on v2, so the reason comment must go on v2.
  await client.goto(`${new URL(client.url()).pathname}?v=1`);
  await expect(verdictRow(client, title)).toContainText(`Your review of ${title} v2`);
  const v1 = await client.getByRole("region", { name: "Mix" }).getAttribute("data-version-id");
  await pick(client, title, "Request changes").click();
  await expect(client.getByRole("region", { name: "Mix" })).not.toHaveAttribute("data-version-id", v1!);
  await expect(client.getByLabel("Comment", { exact: true })).toBeFocused();
  await comment(client, "Too dark.", "J.M.");
  await expect(verdictRow(client, title).getByTestId("verdict-reason")).toHaveText("1 comment from you on this mix says what should change.");
  await ctx.close();
});
