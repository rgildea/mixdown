import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { clientPage, wav, openShare, closeShare, createLinkIn } from "./share";
import { addTrack as addTrackOnPage, newProject, projectMenu } from "./projects";
import { adminAddTrack, adminAddVersion, adminCreateTrack, adminSql, captureAction, decodeSession, expectFailedSaveKeepsFocus, publicAuth, replayAction } from "./tamper";
import { DEV, DEV2 } from "./users";

// Record a review on the client's behalf (#178, ADR 0020, mockup A): the studio records what the client said outside
// Mixdown, it shows as "recorded by …" to the studio and "recorded by the studio" to the client, and the studio can
// withdraw an approval at the client's request. The tamper test proves the server refuses a guest and another studio.

const sheet = (page: Page) => page.getByRole("table", { name: "Tracks" });
const studioRow = (page: Page, title: string) => sheet(page).getByRole("row", { name: title, exact: true });

async function addTrack(page: Page, projectPath: string, title: string) {
  await page.goto(projectPath);
  await addTrackOnPage(page, title, { name: `${title}.wav`, mimeType: "audio/wav", buffer: wav(4) });
}

test("the studio records a client's review, the client sees it, and the studio withdraws an approval", { tag: "@webkit" }, async ({ page, browser }) => {
  test.slow(); // two uploads and two browsers
  const stamp = Date.now();
  const a = `Headlights ${stamp}`;
  const b = `Overpass ${stamp}`;
  await signIn(page, DEV);
  const projectPath = await newProject(page, `Recorded ${stamp}`, { client: "J.M." });
  await addTrack(page, projectPath, a);
  await addTrack(page, projectPath, b);
  await page.goto(projectPath);

  // Step 1: the client's verdicts. A change request needs a reason before Next (#292): the member's own comment on
  // that mix; the client's note doesn't count (#637).
  await projectMenu(page, "Record client review…");
  const dialog = page.getByRole("dialog", { name: "Record a review for your client" });
  await dialog.getByRole("group", { name: `Client's review of ${a}` }).getByRole("button", { name: "Approve", exact: true }).click();
  await dialog.getByRole("group", { name: `Client's review of ${b}` }).getByRole("button", { name: "Request changes" }).click();
  await expect(dialog.getByText(`Comment on ${b} first with what they asked for.`)).toBeVisible();
  await dialog.getByLabel(/Their note/).fill("Sounds great, just the vocal.");
  await dialog.getByRole("button", { name: "Next" }).click();
  await expect(dialog.getByText("Say what should change: comment on each track marked Request changes.")).toBeVisible();
  await expect(dialog.getByLabel(/Their note/)).not.toHaveAttribute("aria-invalid", "true");
  // The member comments on both tracks (A's is for the second client below), then records again.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  adminSql(
    `insert into public.comments (track_id, version_id, at_ms, body, author_user_id, author_name)
     select id, current_version_id, null, 'What they asked for', created_by, 'R.G.' from public.tracks where title in ('${a}', '${b}')`,
  );
  await page.reload();
  await projectMenu(page, "Record client review…");
  await dialog.getByRole("group", { name: `Client's review of ${a}` }).getByRole("button", { name: "Approve", exact: true }).click();
  await dialog.getByRole("group", { name: `Client's review of ${b}` }).getByRole("button", { name: "Request changes" }).click();
  await expect(dialog.getByText("1 comment from you", { exact: false })).toBeVisible();
  await dialog.getByLabel(/Their note/).fill("Sounds great, just the vocal.");
  await dialog.getByRole("button", { name: "Next" }).click();

  // Step 2: the client's name comes from the project; Record needs the tick.
  const confirm = page.getByRole("dialog", { name: "Record this review for your client?" });
  await expect(confirm.getByText("Approve 1, request changes on 1.")).toBeVisible();
  await expect(confirm.getByLabel("Client's name")).toHaveValue("J.M.");
  await confirm.getByRole("button", { name: "Email" }).click();
  await expect(confirm.getByRole("button", { name: "Record review" })).toBeDisabled();
  await confirm.getByLabel(/gave this review outside Mixdown/).check();
  // A failed save leaves focus on the button, which ignores another press while it saves (#759).
  await expectFailedSaveKeepsFocus(page, confirm.getByRole("button", { name: /^Record/ }));
  await expect(confirm.getByText("Couldn't record the review. Check your connection and try again.")).toBeVisible();
  await confirm.getByRole("button", { name: "Record review" }).click();
  await expect(confirm).toBeHidden();

  // The studio sees who recorded it, and how it arrived.
  await expect(studioRow(page, a).getByTestId("track-status")).toContainText("Approved");
  await expect(studioRow(page, a).getByTestId("track-status")).toContainText(/J\.M\. · recorded by \S/);
  await expect(studioRow(page, b).getByTestId("track-status")).toContainText("Changes requested");
  const latest = page.getByRole("region", { name: "Review notes" });
  // The notes name the recorder exactly as the STATUS column does (#290).
  const recorder = /recorded by (.+?)(?: ·|$)/.exec(await studioRow(page, a).getByTestId("track-status").innerText())![1].trim();
  await expect(latest).toContainText(`J.M. · recorded by ${recorder} · by email`);
  await expect(latest).toContainText(`${recorder} recorded this for J.M., who reviewed outside Mixdown.`);
  await expect(latest).toContainText("by email");
  await expect(latest).toContainText("Sounds great, just the vocal.");
  await expect(latest).toContainText("who reviewed outside Mixdown");

  // On a phone, B's change requests row doesn't squeeze the titles (#297): TITLE keeps the width the other columns
  // leave (216 px at 390 px wide; it was 72 px when the row added empty columns).
  const desktop = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  for (const title of [a, b]) {
    const cell = studioRow(page, title).locator("td").nth(2);
    await expect.poll(async () => (await cell.boundingBox())?.width ?? 0).toBeGreaterThan(180);
  }

  // On a narrow desktop (#617, #621), TITLE takes what STATUS and the actions leave, and "J.M. · recorded by …" stays
  // on one line of text-xs beside its badge, never a word per line.
  await page.setViewportSize({ width: 1024, height: 800 });
  for (const title of [a, b]) {
    const cell = studioRow(page, title).locator("td").nth(2);
    await expect.poll(async () => (await cell.boundingBox())?.width ?? 0).toBeGreaterThan(140);
  }
  const names = studioRow(page, a).getByTestId("track-status").getByText(/recorded by/);
  await expect.poll(async () => (await names.boundingBox())?.height ?? Infinity).toBeLessThanOrEqual(16 + 1);

  // A second client with an 80-character name and no spaces requests changes on A and approves B: A shows the
  // "Changes requested by …" tag, B the name beside Approved. Both wrap inside STATUS's 16rem (#621 review), never
  // painting over TITLE or pushing ⋯ out.
  const long = `W${stamp}`.padEnd(80, "x");
  await projectMenu(page, "Record client review…");
  await dialog.getByRole("group", { name: `Client's review of ${a}` }).getByRole("button", { name: "Request changes" }).click();
  await dialog.getByRole("group", { name: `Client's review of ${b}` }).getByRole("button", { name: "Approve", exact: true }).click();
  await dialog.getByLabel(/Their note/).fill("Brighter, please.");
  await dialog.getByRole("button", { name: "Next" }).click();
  await confirm.getByLabel("Client's name").fill(long);
  await confirm.getByRole("button", { name: "Email" }).click();
  await confirm.getByLabel(/gave this review outside Mixdown/).check();
  await confirm.getByRole("button", { name: "Record review" }).click();
  await expect(confirm).toBeHidden();
  await expect(studioRow(page, a).getByTestId("track-status")).toContainText(`Changes requested by ${long}`);
  for (const title of [a, b]) {
    const row = studioRow(page, title);
    const status = row.getByTestId("track-status");
    await expect.poll(async () => (await row.locator("td").nth(2).boundingBox())?.width ?? 0).toBeGreaterThan(140);
    const cell = (await status.boundingBox())!;
    for (const item of await status.locator("span > *").all()) {
      const box = (await item.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(cell.x);
      expect(box.x + box.width).toBeLessThanOrEqual(cell.x + cell.width + 0.5);
      // And its text fits its own box: a tag that stopped wrapping would paint past it.
      expect(await item.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
    }
    // ⋯ wholly on screen once scrolled to (the sheet sits below the player): never pushed off the right edge.
    const actions = row.getByRole("button", { name: `Actions for ${title}` });
    await actions.scrollIntoViewIfNeeded();
    await expect(actions).toBeInViewport({ ratio: 1 });
  }
  await page.setViewportSize(desktop);

  // The client sees it was recorded by the studio, never by whom.
  const panel = await openShare(page);
  await createLinkIn(panel);
  const sharePath = new URL(await panel.getByLabel("Share link").inputValue()).pathname;
  await closeShare(page);
  const guest = await clientPage(browser);
  await guest.page.goto(sharePath);
  await guest.page.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(sheet(guest.page).getByRole("row", { name: a, exact: true })).toContainText("Approved");
  await expect(sheet(guest.page).getByRole("row", { name: a, exact: true })).toContainText("J.M. · recorded by the studio");
  await expect(sheet(guest.page).getByRole("row", { name: b, exact: true })).toContainText("recorded by the studio");

  // The studio withdraws A's approval at the client's request: A goes back to In review.
  await page.reload();
  await studioRow(page, a).getByRole("button", { name: `Actions for ${a}` }).click();
  await page.getByRole("menuitem", { name: "Withdraw J.M.'s approval…" }).click();
  const withdraw = page.getByRole("dialog", { name: `Withdraw J.M.'s approval of ${a}?` });
  await withdraw.getByRole("button", { name: "Withdraw approval" }).click();
  await expect(withdraw).toBeHidden();
  // The second client's change request is all that's left on A.
  await expect(studioRow(page, a).getByTestId("track-status")).toContainText("Changes requested");
  await expect(studioRow(page, a).getByTestId("track-status")).not.toContainText("Approved");
  await guest.ctx.close();
});

test("Approve all in the record dialog: Undo restores the picks, and it records Approve on every track", { tag: "@webkit" }, async ({ page }) => {
  const stamp = Date.now();
  const [a, b] = [`First ${stamp}`, `Second ${stamp}`];
  const first = await adminCreateTrack(DEV, a);
  await adminAddVersion(DEV, first.id, 1);
  await signIn(page, DEV);
  await page.goto(`/projects/${first.project_id}`);
  const dialog = page.getByRole("dialog", { name: "Record a review for your client" });
  const pick = (title: string, name: string) =>
    dialog.getByRole("group", { name: `Client's review of ${title}` }).getByRole("button", { name, exact: true });
  const all = dialog.getByRole("button", { name: "Approve all" });

  // One track: nothing to approve in bulk.
  await projectMenu(page, "Record client review…");
  await expect(pick(a, "Approve")).toBeVisible();
  await expect(all).toHaveCount(0);

  await adminAddVersion(DEV, await adminAddTrack(DEV, first.project_id, b), 1);
  await page.reload();
  await projectMenu(page, "Record client review…");
  await pick(b, "Request changes").click();
  await dialog.getByRole("button", { name: "Next" }).click();
  const refused = dialog.getByText("Say what should change: comment on each track marked Request changes.");
  await expect(refused).toBeVisible();

  // Approve all flips Request changes too, and takes its hint and the error with it. Focus stays for Undo.
  await all.click();
  await expect(pick(a, "Approve")).toHaveAttribute("aria-pressed", "true");
  await expect(pick(b, "Approve")).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByText(`Comment on ${b} first`, { exact: false })).toHaveCount(0);
  await expect(refused).toHaveCount(0);
  const undo = dialog.getByRole("button", { name: "Undo" });
  await expect(undo).toBeFocused();
  await undo.click();
  await expect(pick(a, "Approve")).toHaveAttribute("aria-pressed", "false");
  await expect(pick(b, "Request changes")).toHaveAttribute("aria-pressed", "true");

  // Changing a track by hand ends Undo; with every track on Approve there is nothing left to approve.
  await all.click();
  await pick(b, "Request changes").click();
  await expect(undo).toHaveCount(0);
  await pick(b, "Approve").click();
  await expect(all).toBeDisabled();

  await dialog.getByRole("button", { name: "Next" }).click();
  const confirm = page.getByRole("dialog", { name: "Record this review for your client?" });
  await expect(confirm.getByText("Approve 2.")).toBeVisible();
  await confirm.getByLabel("Client's name").fill("J.M.");
  await confirm.getByLabel(/gave this review outside Mixdown/).check();
  await confirm.getByRole("button", { name: "Record review" }).click();
  await expect(confirm).toBeHidden();
  for (const title of [a, b]) await expect(studioRow(page, title).getByTestId("track-status")).toContainText("Approved");
});

test("Next and Back move keyboard focus to the new step's heading (#901)", { tag: "@webkit" }, async ({ page }) => {
  const title = `Focus ${Date.now()}`;
  await signIn(page, DEV);
  const track = await adminCreateTrack(DEV, title);
  await adminAddVersion(DEV, track.id, 1);
  await page.goto(`/projects/${track.project_id}`);
  await projectMenu(page, "Record client review…");
  const heading = (name: string) => page.getByRole("dialog").getByRole("heading", { name });
  const approve = page.getByRole("dialog").getByRole("button", { name: "Approve", exact: true });
  await expect(approve).toBeFocused(); // opening starts on the first control, not the heading
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Next" }).press("Enter");
  await expect(heading("Record this review for your client?")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Client's name")).toBeFocused(); // the keyboard carries on in the new step
  await page.getByRole("button", { name: "Back" }).press("Enter");
  await expect(heading("Record a review for your client")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(approve).toBeFocused();

  // Closed on step 2, it opens again on step 1's first control.
  await page.getByRole("button", { name: "Next" }).press("Enter");
  await expect(heading("Record this review for your client?")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await projectMenu(page, "Record client review…");
  await expect(approve).toBeFocused();
});

test("tamper: a guest or another studio can't record a review for the client (raw API and Server Action)", async ({ page, browser }) => {
  const title = `Tamper record ${Date.now()}`;
  const shared = await adminCreateTrack(DEV, title);
  await adminAddVersion(DEV, shared.id, 1);
  await signIn(page, DEV);
  await page.goto(`/projects/${shared.project_id}`);
  const panel = await openShare(page);
  await createLinkIn(panel);
  const sharePath = new URL(await panel.getByLabel("Share link").inputValue()).pathname;
  await closeShare(page);

  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);
  const { auth, anon } = publicAuth();
  const rest = auth.replace(/\/auth\/v1$/, "/rest/v1");
  const record = (token: string | undefined) =>
    fetch(`${rest}/rpc/record_review_for_client`, {
      method: "POST",
      headers: { apikey: anon, Authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        p_project_id: shared.project_id,
        p_verdicts: [{ track_id: shared.id, version_id: crypto.randomUUID(), verdict: "approve" }],
        p_note: "",
        p_client_name: "J.M.",
        p_arrived_via: "",
      }),
    });
  // The guest's own session is refused before any version check.
  const asGuest = await record(decodeSession(await ctx.cookies())?.access_token);
  expect(asGuest.status).toBe(403);
  expect(((await asGuest.json()) as { code: string }).code).toBe("42501");
  // Positive control: the engineer's session reaches it (a made-up version is stale, not denied).
  const asStudio = await record(decodeSession(await page.context().cookies())?.access_token);
  expect(((await asStudio.json()) as { code: string }).code).toBe("MX409");

  // The same through the Server Action (#396): captured from the studio's dialog (never sent), then replayed.
  await projectMenu(page, "Record client review…");
  const dialog = page.getByRole("dialog", { name: "Record a review for your client" });
  await dialog.getByRole("group", { name: `Client's review of ${title}` }).getByRole("button", { name: "Approve", exact: true }).click();
  await dialog.getByRole("button", { name: "Next" }).click();
  const confirm = page.getByRole("dialog", { name: "Record this review for your client?" });
  await confirm.getByLabel("Client's name").fill("J.M.");
  await confirm.getByLabel(/gave this review outside Mixdown/).check();
  const call = await captureAction(page, () => confirm.getByRole("button", { name: "Record review" }).click());
  const args = [shared.project_id, { verdicts: [{ trackId: shared.id, versionId: crypto.randomUUID(), verdict: "approve" }], note: "", clientName: "J.M." }];
  // Another studio replays it with its own session: the action reaches record_review_for_client, which refuses.
  const other = await browser.newPage();
  await signIn(other, DEV2);
  expect(await replayAction(other.request, call, args)).toEqual({ ok: false, error: "You can't record a review for this project." });
  // Positive control: the studio's own session gets past the refusal (a made-up version is stale).
  expect(await replayAction(page.request, call, args)).toMatchObject({ ok: false, error: expect.stringContaining("new mix since you opened") });
  // The guest's session never runs the action: from /projects/* the proxy sends it to sign in (307), and on the guest's
  // own review page, whose code uses only submit and withdraw, Next answers 200 with `{}` (no action result) instead of
  // running it. So recordReview's own guest check is defence in depth, proved only by the raw RPC test above.
  // With the real current version, so a replay that ran would record a review.
  const current = adminSql(`select current_version_id from public.tracks where id = '${shared.id}'`);
  const real = JSON.stringify([shared.project_id, { verdicts: [{ trackId: shared.id, versionId: current, verdict: "approve" }], note: "", clientName: "J.M." }]);
  const action = { "next-action": call.headers["next-action"], "content-type": "text/plain;charset=UTF-8", origin: call.headers.origin };
  const fromProjects = await ctx.request.post(call.url, { headers: action, data: real, maxRedirects: 0 });
  expect(fromProjects.status()).toBe(307);
  const fromReview = await ctx.request.post(client.url(), { headers: action, data: real, maxRedirects: 0 });
  expect(fromReview.status()).toBe(200);
  expect(await fromReview.text()).toBe("{}");
  // Nothing was recorded by any of the replays.
  expect(adminSql(`select count(*) from public.review_submissions where project_id = '${shared.project_id}'`)).toBe("0");
  await other.close();
  await ctx.close();
});
