import { expect, test, type Browser, type Page } from "@playwright/test";
import { CLIENT_MIX, clientPage, engineerShares } from "./share";
import { adminSql } from "./tamper";
import { DEV } from "./users";

// "Files are ready" email (#456, ADR 0014 point 12, approved mockups 456-*), end to end against Mailpit. Serial: it
// drains the whole outbox and clears the send log. The 10-minute hold is skipped by backdating this project's rows (and
// the 10-minute gap between two emails by aging its send log entries), and the test calls the drain itself (locally
// pg_cron has no email_drain_url). The rules' edge cases (dedupe, two devices, re-release, renders) are pgTAP's
// (files_ready_email.test.sql).

const MAILPIT = process.env.MAILPIT_URL ?? "http://127.0.0.1:55324";
const KEY = "local-dev-email-worker-key";
type Message = { ID: string; Subject: string; Text: string; HTML: string };

async function mailTo(email: string): Promise<Message[]> {
  const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`);
  const list = ((await res.json()) as { messages?: { ID: string }[] }).messages ?? [];
  return Promise.all(list.map(async (m) => (await (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`)).json()) as Message));
}

/** A client opens the link and asks for emails on the review page (#262's field, #456's words). */
async function clientOptsIn(browser: Browser, sharePath: string, email: string) {
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  const optIn = client.getByRole("region", { name: "Email updates" });
  await optIn.getByRole("button", { name: "Email me" }).click();
  await optIn.getByLabel("Email for new versions and files").fill(email);
  await optIn.getByRole("button", { name: "Email me" }).click();
  await expect(optIn).toContainText("You'll get an email about new versions and your files");
  await ctx.close();
}

async function release(page: Page, projectUrl: string, payment: RegExp) {
  await page.goto(`${projectUrl}/delivery`);
  await page.getByRole("radio", { name: payment }).check();
  await page.getByRole("button", { name: /^Release (files|to )/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Delivery" })).toBeVisible();
}

/** Past the hold and the gap, then one drain. */
async function drain(page: Page, projectId: string) {
  adminSql(`update private.email_outbox set created_at = now() - interval '11 minutes' where project_id = '${projectId}' and sent_at is null;
            update private.email_sends set sent_at = now() - interval '1 hour' where project_id = '${projectId}';`);
  expect((await page.request.post("/api/email/drain", { headers: { "x-email-worker-key": KEY }, data: {} })).status()).toBe(202);
}

test.beforeEach(() => {
  // Nothing else in the outbox may go out in these tests (rows from earlier tests and runs).
  adminSql(`update private.email_outbox set sent_at = now(), last_error = 'e2e' where sent_at is null;
            delete from private.email_sends;`);
});

test("a release emails an opted-in client once, after the hold, with the review link and the file names", async ({ page, browser }) => {
  test.slow(); // a share, an opt-in, a release, two drains
  const stamp = Date.now();
  const email = `files-${stamp}@example.test`;
  const { projectUrl, projectId, sharePath } = await engineerShares(page, `Files email ${stamp}`);
  const project = adminSql(`select title from public.projects where id = '${projectId}'`);
  await clientOptsIn(browser, sharePath, email);

  await release(page, projectUrl, /Free download/);
  // The Released panel says who Mixdown emails, masked (#584's panel, mockup 456-released).
  await expect(page.getByTestId("released-line")).toHaveText(
    "The files are on C.S.'s review link now. Mixdown emails the 1 address that asked (f…@…) about 10 minutes after release; tell anyone else yourself.",
  );
  // Held: nothing goes before 10 minutes.
  expect((await page.request.post("/api/email/drain", { headers: { "x-email-worker-key": KEY }, data: {} })).status()).toBe(202);
  await page.waitForTimeout(2_000);
  expect(await mailTo(email)).toHaveLength(0);

  await drain(page, projectId);
  await expect.poll(async () => (await mailTo(email)).length, { timeout: 15_000 }).toBe(1);
  const [mail] = await mailTo(email);
  expect(mail.Subject).toBe(`Your files for ${project} are ready`);
  expect(mail.Text).toContain(CLIENT_MIX.name);
  expect(mail.Text).toMatch(new RegExp(`Open your files: https?://[^ ]+${sharePath.replace(/[/]/g, "\\/")}`));
  // No download links: no storage URL.
  expect(mail.HTML).not.toContain("55340");
  expect(mail.Text).not.toContain("55340");

  // Once only.
  await drain(page, projectId);
  await page.waitForTimeout(2_000);
  expect(await mailTo(email)).toHaveLength(1);

  // An address added after the release gets nothing for it, so the panel doesn't name it (#593).
  await clientOptsIn(browser, sharePath, `late-${stamp}@example.test`);
  await page.reload();
  await expect(page.getByTestId("released-line")).toContainText("Mixdown emails the 1 address that asked (f…@…)");
});

test("Require payment emails 'ready once paid', and marking it paid emails 'ready'", async ({ page, browser }) => {
  test.slow();
  const stamp = Date.now();
  const email = `paid-${stamp}@example.test`;
  const { projectUrl, projectId, sharePath } = await engineerShares(page, `Files paid ${stamp}`);
  const project = adminSql(`select title from public.projects where id = '${projectId}'`);
  await clientOptsIn(browser, sharePath, email);

  await release(page, projectUrl, /Require payment/);
  await expect(page.getByTestId("released-line")).toContainText("that they're ready once paid, and again when you mark it paid.");
  await drain(page, projectId);
  await expect.poll(async () => (await mailTo(email)).map((m) => m.Subject), { timeout: 15_000 }).toEqual([`Your files for ${project} are ready once paid`]);
  expect((await mailTo(email))[0].Text).toContain("The files unlock once your engineer marks your payment as received.");

  await page.getByTestId("delivery-payment").getByRole("button", { name: "Mark as paid" }).click();
  await expect(page.getByTestId("delivery-payment")).toContainText("Marked paid");
  await expect(page.getByTestId("released-line")).toContainText("about 10 minutes after you marked it paid;");
  await drain(page, projectId);
  await expect.poll(async () => (await mailTo(email)).length, { timeout: 15_000 }).toBe(2);
  expect((await mailTo(email)).map((m) => m.Subject).sort()).toEqual([`Your files for ${project} are ready`, `Your files for ${project} are ready once paid`]);
});

test("a withdraw inside the hold sends nothing", async ({ page, browser }) => {
  const stamp = Date.now();
  const email = `withdrawn-${stamp}@example.test`;
  const { projectUrl, projectId, sharePath } = await engineerShares(page, `Files withdrawn ${stamp}`);
  await clientOptsIn(browser, sharePath, email);
  await release(page, projectUrl, /Free download/);
  await page.getByRole("button", { name: "Withdraw…" }).click();
  await page.getByRole("dialog", { name: /Withdraw the delivery/ }).getByRole("button", { name: "Withdraw delivery" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Release files" })).toBeVisible();
  await drain(page, projectId);
  // The drain runs after its 202 and says nothing when done: only time can show it sent nothing.
  await page.waitForTimeout(3_000);
  expect(await mailTo(email)).toHaveLength(0);
  expect(adminSql(`select count(*) from private.email_outbox where project_id = '${projectId}' and kind = 'files_released' and last_error = 'delivery withdrawn or replaced'`)).toBe("1");
});

test("a client who says they've paid emails the studio once, with a link to the Delivery page (#728)", async ({ page, browser }) => {
  const { projectUrl, projectId, sharePath } = await engineerShares(page, `Says paid email ${Date.now()}`);
  const project = adminSql(`select title from public.projects where id = '${projectId}'`);
  await release(page, projectUrl, /Require payment/);
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await client.getByRole("button", { name: "I've paid" }).click();
  await expect(client.getByTestId("payment-claimed")).toBeVisible();

  // No hold: the next drain sends it, and a second one sends nothing more.
  const mails = async () => (await mailTo(DEV)).filter((m) => m.Subject === `Your client says they've paid for ${project}`);
  const drainNow = async () =>
    expect((await page.request.post("/api/email/drain", { headers: { "x-email-worker-key": KEY }, data: {} })).status()).toBe(202);
  await drainNow();
  await expect.poll(async () => (await mails()).length, { timeout: 15_000 }).toBe(1);
  const [mail] = await mails();
  expect(mail.Text).toContain("The files are still locked.");
  expect(mail.HTML).not.toContain(sharePath);
  const link = mail.Text.match(/Open the delivery: (\S+)/)![1];
  expect(new URL(link).pathname).toBe(`/projects/${projectId}/delivery`);
  await drainNow();
  await page.waitForTimeout(2_000);
  expect(await mails()).toHaveLength(1);

  await page.goto(new URL(link).pathname);
  await expect(page.getByTestId("delivery-payment")).toContainText("Your client says they've paid".replace("Your client", "C.S."));
  await ctx.close();
});
