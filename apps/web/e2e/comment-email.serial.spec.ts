import { expect, test } from "@playwright/test";
import { clientPage, engineerShares } from "./share";
import { adminSql } from "./tamper";
import { DEV } from "./users";
import { projectPathOf, trackIdOf } from "./projects";

// Email the studio when a client comments (ADR 0014, #116), end to end against Mailpit. Serial: it drains the whole
// outbox and clears the send log, so no other test may be posting comments meanwhile. The 10-minute window is
// skipped by backdating this track's rows; locally pg_cron never calls the drain (no email_drain_url), so the test
// calls it itself with the local key from .env.example.

const MAILPIT = process.env.MAILPIT_URL ?? "http://127.0.0.1:55324";
const KEY = "local-dev-email-worker-key";
type Message = { ID: string; Subject: string; Text: string; HTML: string };

async function mailTo(email: string, subjectHas: string): Promise<Message[]> {
  const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${email}" subject:"${subjectHas}"`)}`);
  const list = ((await res.json()) as { messages?: { ID: string }[] }).messages ?? [];
  return Promise.all(list.map(async (m) => (await (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`)).json()) as Message));
}

test("a client's comments reach the engineer as one email after the window", async ({ page, browser }) => {
  const title = `Mail ${Date.now()}`;
  const { trackUrl, sharePath } = await engineerShares(page, title);
  const trackId = trackIdOf(trackUrl);

  // Nothing else in the outbox may go out in this test (other tracks' rows from earlier runs).
  adminSql(`update private.email_outbox set sent_at = now(), last_error = 'e2e' where sent_at is null and track_id is distinct from '${trackId}';
            delete from private.email_sends;`);

  // A studio comment adds nothing.
  await page.reload();
  await page.getByLabel("Comment", { exact: true }).focus();
  const nameField = page.getByLabel("Your name");
  if (await nameField.isVisible()) await nameField.fill("R.G.");
  await page.getByLabel("Comment", { exact: true }).fill("Studio note");
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.getByText("Studio note")).toBeVisible();
  expect(adminSql(`select count(*) from private.email_outbox where track_id = '${trackId}'`)).toBe("0");

  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect.poll(() => client.locator("audio").evaluate((a: HTMLAudioElement) => a.duration)).toBeGreaterThan(5);
  const post = async (at: number | null, text: string) => {
    if (at !== null) await client.locator("audio").evaluate((a: HTMLAudioElement, s) => (a.currentTime = s), at);
    await client.getByLabel("Comment", { exact: true }).focus();
    if (at === null) await client.getByRole("button", { name: /Remove timestamp/ }).click();
    const name = client.getByLabel("Your name");
    if (await name.isVisible()) await name.fill("C.S.");
    await client.getByLabel("Comment", { exact: true }).fill(text);
    await client.getByRole("button", { name: "Post comment" }).click();
    await expect(client.getByRole("region", { name: "Comments" }).getByText(text)).toBeVisible();
  };
  await post(1, "Vocal a touch loud");
  await post(4, `Try <b>this</b> & "that"`);
  await post(null, "Love it overall");
  expect(adminSql(`select count(*) from private.email_outbox where track_id = '${trackId}' and sent_at is null`)).toBe("3");

  // Inside the window: a drain sends nothing.
  const drain = (key?: string) =>
    page.request.post("/api/email/drain", { headers: key ? { "x-email-worker-key": key } : {}, data: {} });
  expect((await drain(KEY)).status()).toBe(202);
  // The drain runs after its 202 and says nothing when done, and this proves it sent NOTHING: only time can show it.
  await page.waitForTimeout(2_000);
  expect(await mailTo(DEV, title)).toHaveLength(0);

  // Past the window. A missing or wrong key: 401, and nothing is sent.
  adminSql(`update private.email_outbox set created_at = now() - interval '11 minutes' where track_id = '${trackId}'`);
  expect((await drain()).status()).toBe(401);
  expect((await drain("wrong-key")).status()).toBe(401); // refused before anything is queued: nothing to wait for
  expect(adminSql(`select count(*) from private.email_outbox where track_id = '${trackId}' and sent_at is null`)).toBe("3");
  expect(await mailTo(DEV, title)).toHaveLength(0);

  // The right key: one email with all three.
  expect((await drain(KEY)).status()).toBe(202);
  await expect.poll(async () => (await mailTo(DEV, title)).length, { timeout: 20_000 }).toBe(1);
  const [mail] = await mailTo(DEV, title);
  expect(mail.Subject).toBe(`${title}: 3 new comments from C.S.`);
  expect(mail.Text).toContain("v1 · Whole mix · C.S.");
  expect(mail.Text).toContain("v1 · 0:01 · C.S.");
  expect(mail.Text).toContain("v1 · 0:04 · C.S.");
  expect(mail.Text).toContain(`${projectPathOf(trackUrl)}?track=${trackId}`); // the track on its project page (#417)
  expect(mail.HTML).toContain("Try &lt;b&gt;this&lt;/b&gt; &amp; &quot;that&quot;");
  expect(mail.HTML).not.toContain("<b>this</b>");
  // No share link, no audio URL: a forwarded email can't open the track without signing in.
  for (const body of [mail.Text, mail.HTML]) {
    expect(body).not.toMatch(/\/s\/|\/listen\/|\/review\/|X-Amz-|127\.0\.0\.1:55340|r2\.cloudflarestorage/);
  }
  expect(adminSql(`select count(*) from private.email_outbox where track_id = '${trackId}' and sent_at is null`)).toBe("0");
  await ctx.close();
});
