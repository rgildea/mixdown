import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { clientPage, wav, openShare, closeShare, createLinkIn } from "./share";
import { addTrack as addTrackOnPage, newProject, projectMenu } from "./projects";
import { adminSql, decodeSession } from "./tamper";
import { DEV } from "./users";

// Review emails to the studio (ADR 0020, #171, approved mockups), end to end against Mailpit. Serial: it drains the
// whole outbox and clears the send log, so no other test may be submitting reviews meanwhile. Locally pg_cron never
// calls the drain (no email_drain_url), so the test calls it itself with the local key from .env.example.

const MAILPIT = process.env.MAILPIT_URL ?? "http://127.0.0.1:55324";
const KEY = "local-dev-email-worker-key";
type Message = { ID: string; Subject: string; Text: string; HTML: string };

async function mailTo(email: string, subjectHas: string): Promise<Message[]> {
  const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${email}" subject:"${subjectHas}"`)}`);
  const list = ((await res.json()) as { messages?: { ID: string }[] }).messages ?? [];
  return Promise.all(list.map(async (m) => (await (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`)).json()) as Message));
}

const sheet = (page: Page) => page.getByRole("table", { name: "Tracks" });

async function addTrack(page: Page, projectPath: string, title: string) {
  await page.goto(projectPath);
  await addTrackOnPage(page, title, { name: `${title}.wav`, mimeType: "audio/wav", buffer: wav(4) });
}

test("a client's review emails the studio; the review that approves the last track sends one 'all approved' email", async ({ page, browser }) => {
  test.slow(); // two uploads, two browsers and two drains
  const stamp = Date.now();
  const title = `Mail review ${stamp}`;
  const a = `Headlights ${stamp}`;
  const b = `Overpass ${stamp}`;
  await signIn(page, DEV);
  const projectPath = await newProject(page, title, { client: "J.M." });
  const projectId = projectPath.split("/").pop()!;
  await addTrack(page, projectPath, a);
  await addTrack(page, projectPath, b);
  await page.goto(projectPath);
  const panel = await openShare(page);
  await createLinkIn(panel);
  const sharePath = new URL(await panel.getByLabel("Share link").inputValue()).pathname;
  await closeShare(page);

  // Nothing else in the outbox may go out in this test (rows from earlier tests and runs).
  adminSql(`update private.email_outbox set sent_at = now(), last_error = 'e2e' where sent_at is null;
            delete from private.email_sends;`);
  const drain = () => page.request.post("/api/email/drain", { headers: { "x-email-worker-key": KEY }, data: {} });

  // The client approves A and requests changes on B.
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  // The open track's verdict is in the player (#624): A first, then B from the sheet.
  await client.getByRole("group", { name: `Your review of ${a}` }).getByRole("button", { name: "Approve", exact: true }).click();
  await sheet(client).getByRole("row", { name: b, exact: true }).getByRole("link", { name: b }).click();
  await client.getByRole("group", { name: `Your review of ${b}` }).getByRole("button", { name: "Request changes" }).click();
  // Its reason is the client's comment on B (#637), written past the page; its own comment email is marked sent so
  // only the review's is left. The note goes with the review.
  await expect(client).toHaveURL(/\/review\//);
  await expect(client.getByRole("region", { name: "Your review", exact: true })).toBeVisible();
  const clientIdToken = decodeSession(await ctx.cookies())?.access_token ?? "";
  const clientId = (JSON.parse(Buffer.from(clientIdToken.split(".")[1] ?? "", "base64url").toString() || "{}") as { sub?: string }).sub;
  adminSql(
    `insert into public.comments (track_id, version_id, at_ms, body, author_user_id, author_name)
     select id, current_version_id, null, 'Vocal buried', '${clientId}', 'J.M.' from public.tracks where title = '${b}';
     update private.email_outbox set sent_at = now(), last_error = 'e2e' where sent_at is null;`,
  );
  await client.reload();
  await client.getByRole("region", { name: "Your review", exact: true }).getByRole("button", { name: "Submit review" }).click();
  const dialog = client.getByRole("dialog", { name: "Send your review?" });
  await dialog.getByLabel(/Note to the studio/).fill(`Vocal <up> & "louder"`);
  await dialog.getByLabel("Your name").fill("J.M.");
  await dialog.getByRole("button", { name: "Send review" }).click();
  await expect(dialog).toBeHidden();
  expect(adminSql(`select kind from private.email_outbox where project_id = '${projectId}' and sent_at is null`)).toBe("review_submitted");

  // No window: the next drain sends it.
  expect((await drain()).status()).toBe(202);
  await expect.poll(async () => (await mailTo(DEV, title)).length, { timeout: 20_000 }).toBe(1);
  const [mail] = await mailTo(DEV, title);
  expect(mail.Subject).toBe(`${title}: J.M. approved 1, requested changes on 1`);
  expect(mail.Text).toContain("Approved 1 of 2 tracks, requested changes on 1");
  expect(mail.Text).toContain(`01 ${a} v1 · Approved`);
  expect(mail.Text).toContain(`02 ${b} v1 · Changes requested`);
  expect(mail.Text).toMatch(new RegExp(`1 open comment: \\S+/projects/${projectId}\\?track=[0-9a-f-]{36}#comments`));
  expect(mail.Text).toContain(`/projects/${projectId}`);
  expect(mail.HTML).toContain("Vocal &lt;up&gt; &amp; &quot;louder&quot;");
  for (const body of [mail.Text, mail.HTML]) {
    expect(body).not.toMatch(/\/s\/|\/review\/|X-Amz-|127\.0\.0\.1:55340|r2\.cloudflarestorage/);
  }

  // The studio records J.M.'s approval of B, which approves every track: one "all approved" email, even to the member
  // who recorded it, and no review email.
  await page.goto(projectPath);
  await projectMenu(page, "Record client review…");
  const record = page.getByRole("dialog", { name: "Record a review for your client" });
  await record.getByRole("group", { name: `Client's review of ${b}` }).getByRole("button", { name: "Approve", exact: true }).click();
  await record.getByRole("button", { name: "Next" }).click();
  const confirm = page.getByRole("dialog", { name: "Record this review for your client?" });
  await confirm.getByLabel(/gave this review outside Mixdown/).check();
  await confirm.getByRole("button", { name: "Record review" }).click();
  await expect(confirm).toBeHidden();
  expect(adminSql(`select kind from private.email_outbox where project_id = '${projectId}' and sent_at is null`)).toBe("project_approved");

  expect((await drain()).status()).toBe(202);
  await expect.poll(async () => (await mailTo(DEV, `${title}: all 2 tracks approved`)).length, { timeout: 20_000 }).toBe(1);
  const [done] = await mailTo(DEV, `${title}: all 2 tracks approved`);
  expect(done.Text).toContain(`${title} is approved`);
  expect(done.Text).toMatch(/The last approval came from J\.M\., recorded by \S/);
  expect(done.Text).toContain(`01 ${a} v1 · Approved by J.M.`);
  expect(done.Text).toMatch(new RegExp(`02 ${b} v1 · Approved by J\\.M\\. · recorded by \\S`));
  expect(await mailTo(DEV, `${title}: review recorded`)).toHaveLength(0);
  expect(adminSql(`select count(*) from private.email_outbox where project_id = '${projectId}' and sent_at is null`)).toBe("0");
  await ctx.close();
});

test("a client who comments on two tracks and then reviews both sends the studio one email, with both counts (#931)", async ({ page, browser }) => {
  test.slow(); // two uploads, two browsers and two drains
  const stamp = Date.now();
  const title = `One mail ${stamp}`;
  const a = `Headlights ${stamp}`;
  const b = `Overpass ${stamp}`;
  await signIn(page, DEV);
  const projectPath = await newProject(page, title, { client: "J.M." });
  const projectId = projectPath.split("/").pop()!;
  await addTrack(page, projectPath, a);
  await addTrack(page, projectPath, b);
  await page.goto(projectPath);
  const panel = await openShare(page);
  await createLinkIn(panel);
  const sharePath = new URL(await panel.getByLabel("Share link").inputValue()).pathname;
  await closeShare(page);
  adminSql(`update private.email_outbox set sent_at = now(), last_error = 'e2e' where sent_at is null;
            delete from private.email_sends;`);
  const drain = () => page.request.post("/api/email/drain", { headers: { "x-email-worker-key": KEY }, data: {} });

  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  const comment = async (text: string) => {
    await client.getByLabel("Comment", { exact: true }).focus();
    const name = client.getByLabel("Your name");
    if (await name.isVisible()) await name.fill("J.M.");
    await client.getByLabel("Comment", { exact: true }).fill(text);
    await client.getByRole("button", { name: "Post comment" }).click();
    await expect(client.getByRole("region", { name: "Comments" }).getByText(text)).toBeVisible();
  };
  // A note on A, which they approve; the reason on B, where they request changes.
  await comment("Love the intro");
  await client.getByRole("group", { name: `Your review of ${a}` }).getByRole("button", { name: "Approve", exact: true }).click();
  await sheet(client).getByRole("row", { name: b, exact: true }).getByRole("link", { name: b }).click();
  await expect(client.getByRole("group", { name: `Your review of ${b}` })).toBeVisible();
  await comment("Vocal buried");
  await client.getByRole("group", { name: `Your review of ${b}` }).getByRole("button", { name: "Request changes" }).click();
  await client.getByRole("region", { name: "Your review", exact: true }).getByRole("button", { name: "Submit review" }).click();
  const dialog = client.getByRole("dialog", { name: "Send your review?" });
  await dialog.getByRole("button", { name: "Send review" }).click();
  await expect(dialog).toBeHidden();

  expect((await drain()).status()).toBe(202);
  await expect.poll(async () => (await mailTo(DEV, title)).length, { timeout: 20_000 }).toBe(1);
  const [mail] = await mailTo(DEV, title);
  expect(mail.Subject).toBe(`${title}: J.M. approved 1, requested changes on 1`);
  expect(mail.Text).toMatch(new RegExp(`01 ${a} v1 · Approved\\r?\\n1 open comment: `));
  expect(mail.Text).toMatch(new RegExp(`02 ${b} v1 · Changes requested\\r?\\n1 open comment: `));

  // Past the comments' window, the next drain settles them: nothing is left to send.
  adminSql(`update private.email_outbox set created_at = now() - interval '11 minutes' where sent_at is null`);
  expect((await drain()).status()).toBe(202);
  const left = `select count(*) from private.email_outbox o left join public.tracks t on t.id = o.track_id
                where o.sent_at is null and coalesce(o.project_id, t.project_id) = '${projectId}'`;
  await expect.poll(() => adminSql(left)).toBe("0");
  expect(await mailTo(DEV, b)).toHaveLength(0); // a comment email's subject starts with its track
  expect(await mailTo(DEV, a)).toHaveLength(0);
  await ctx.close();
});
