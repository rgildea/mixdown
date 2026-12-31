import { expect, test, type Page } from "@playwright/test";
import { clientPage, engineerShares, openShare } from "./share";
import { trackIdOf } from "./projects";
import { adminAddVersion, adminSql } from "./tamper";
import { DEV } from "./users";

// New-version emails to clients who asked for them (#262, ADR 0014 point 10, approved mockups 262-*), end to end
// against Mailpit. Serial: it drains the whole outbox and clears the send log. The quiet hold is skipped by backdating
// this project's rows, and the test calls the drain itself (locally pg_cron has no email_drain_url).

const MAILPIT = process.env.MAILPIT_URL ?? "http://127.0.0.1:55324";
const KEY = "local-dev-email-worker-key";
type Message = { ID: string; Subject: string; Text: string; HTML: string };

async function mailTo(email: string): Promise<Message[]> {
  const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`);
  const list = ((await res.json()) as { messages?: { ID: string }[] }).messages ?? [];
  return Promise.all(list.map(async (m) => (await (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`)).json()) as Message));
}

const optIn = (client: Page) => client.getByRole("region", { name: "Email updates" });
const addressOf = (projectId: string) =>
  adminSql(`select coalesce(string_agg(notify_email, ','), '') from public.project_access where project_id = '${projectId}'`);

/** A new version, past the quiet hold, then one drain. */
async function uploadAndDrain(page: Page, trackId: string, projectId: string) {
  await adminAddVersion(DEV, trackId);
  adminSql(`update private.email_outbox set created_at = now() - interval '11 minutes' where project_id = '${projectId}' and sent_at is null`);
  expect((await page.request.post("/api/email/drain", { headers: { "x-email-worker-key": KEY }, data: {} })).status()).toBe(202);
}

test.beforeEach(() => {
  // Nothing else in the outbox may go out in these tests (rows from earlier tests and runs).
  adminSql(`update private.email_outbox set sent_at = now(), last_error = 'e2e' where sent_at is null;
            delete from private.email_sends;`);
});

test("a client who opts in gets one email with their review link, and the mail app's one-click unsubscribe stops it", async ({ page, browser }) => {
  test.slow(); // an upload, two drains
  const stamp = Date.now();
  const title = `Opt-in ${stamp}`; // the track; engineerShares names the project "Project …"
  const email = `jm-${stamp}@example.test`;
  const { trackUrl, projectUrl, projectId, sharePath } = await engineerShares(page, title);

  // A: one line under the review, for a client who only listens (#465); Email me opens the field.
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(optIn(client)).toContainText("Want an email when there's a new version or your files are ready? Email me");
  await optIn(client).getByRole("button", { name: "Email me" }).click(); // opens the field (#465)
  await optIn(client).getByLabel("Email for new versions and files").fill("not an address");
  await optIn(client).getByRole("button", { name: "Email me" }).click();
  await expect(optIn(client)).toContainText("Enter an email address like name@example.com.");
  await optIn(client).getByLabel("Email for new versions and files").fill(` ${email} `);
  await optIn(client).getByRole("button", { name: "Email me" }).click();
  await expect(optIn(client)).toContainText("You'll get an email about new versions and your files");
  await expect(optIn(client)).toContainText(`At ${email}.`);
  expect(addressOf(projectId)).toBe(email);

  // The studio sees it in the share card.
  await page.goto(projectUrl);
  const list = (await openShare(page)).getByRole("region", { name: "Client emails" });
  await expect(list).toContainText(email);
  await expect(list).toContainText(/since \w+ \d+/);

  // A new version: one email to the client, with their review link and an unsubscribe link.
  await uploadAndDrain(page, trackIdOf(trackUrl), projectId);
  await expect.poll(async () => (await mailTo(email)).length, { timeout: 20_000 }).toBe(1);
  const [mail] = await mailTo(email);
  expect(mail.Subject).toBe(`New mix of ${title} from your engineer`);
  expect(mail.Text).toContain(`A new mix of ${title} is ready`);
  expect(mail.Text).toContain(`01 ${title}  v2 ·`);
  expect(mail.Text).toMatch(new RegExp(`Listen and review: \\S+${sharePath}(\\s|$)`));
  expect(mail.HTML).not.toMatch(/X-Amz-|127\.0\.0\.1:55340|r2\.cloudflarestorage/);
  const unsubscribeUrl = /Unsubscribe: (\S+)/.exec(mail.Text)![1];
  const token = unsubscribeUrl.split("/").pop()!;
  expect(unsubscribeUrl).toMatch(/\/unsubscribe\/[0-9a-f-]{36}$/);
  const headers = (await (await fetch(`${MAILPIT}/api/v1/message/${mail.ID}/headers`)).json()) as Record<string, string[]>;
  expect(headers["List-Unsubscribe"]?.[0]).toMatch(new RegExp(`^<\\S+/api/unsubscribe/${token}>$`));
  expect(headers["List-Unsubscribe-Post"]?.[0]).toBe("List-Unsubscribe=One-Click");

  // Opening a link changes nothing (mail scanners open every link): the page and a GET of the one-click URL.
  const anon = { headers: { cookie: "" } };
  expect((await client.request.get(`/api/unsubscribe/${token}`, anon)).status()).toBe(405);
  await client.goto(`/unsubscribe/${token}`);
  await expect(client.getByRole("heading", { name: /^Stop emails about / })).toBeVisible();
  await expect(client.getByText(email)).toBeVisible();
  expect(addressOf(projectId)).toBe(email);

  // The mail app's Unsubscribe: a form-encoded POST with no cookies.
  const { request } = await import("@playwright/test");
  const bare = await request.newContext({ baseURL: new URL(page.url()).origin });
  const res = await bare.post(`/api/unsubscribe/${token}`, { form: { "List-Unsubscribe": "One-Click" } });
  expect(res.status()).toBe(200);
  await bare.dispose();
  expect(addressOf(projectId)).toBe("");

  // No more emails, and the old link no longer works.
  await uploadAndDrain(page, trackIdOf(trackUrl), projectId);
  // The drain runs after its 202 and says nothing when done, and this proves it sent NOTHING: only time can show it.
  await page.waitForTimeout(2_000);
  expect(await mailTo(email)).toHaveLength(1);
  await client.goto(`/unsubscribe/${token}`);
  await expect(client.getByRole("heading", { name: "This unsubscribe link no longer works" })).toBeVisible();
  await ctx.close();
});

test("after a review the line waits for the account offer; the studio removes the address; the unsubscribe page's button turns it off", async ({ page, browser }) => {
  const stamp = Date.now();
  test.slow(); // a review, three opt-ins
  const title = `Ask after review ${stamp}`;
  const email = `kl-${stamp}@example.test`;
  const { projectUrl, projectId, sharePath } = await engineerShares(page, title);

  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await client.getByRole("group", { name: `Your review of ${title}` }).getByRole("button", { name: "Approve", exact: true }).click();
  await client.getByRole("region", { name: "Your review", exact: true }).getByRole("button", { name: "Submit review" }).click();
  const dialog = client.getByRole("dialog", { name: "Send your review?" });
  await dialog.getByLabel("Your name").fill("K.L.");
  await dialog.getByRole("button", { name: "Send review" }).click();

  // Right after the review a guest is offered an account instead (#1008), and this line waits (#626) until Not now.
  const offer = client.getByRole("region", { name: "Listener account" });
  await expect(offer).toBeVisible();
  await expect(optIn(client)).toHaveCount(0);
  await offer.getByRole("button", { name: "Not now" }).click();
  await optIn(client).getByRole("button", { name: "Email me" }).click(); // opens the field (#465)
  await optIn(client).getByLabel("Email for new versions and files").fill(email);
  await optIn(client).getByRole("button", { name: "Email me" }).click();
  await expect(optIn(client)).toContainText(`At ${email}.`);

  // The studio removes it (no confirm); the client's card offers the field again.
  await page.goto(projectUrl);
  const list = (await openShare(page)).getByRole("region", { name: "Client emails" });
  await list.getByRole("button", { name: `Remove ${email}` }).click();
  // The row shows only while someone has asked (#619): the last address gone, it goes too.
  await expect(list).toHaveCount(0);
  expect(addressOf(projectId)).toBe("");
  await client.reload();
  await expect(optIn(client)).toContainText("Want an email when there's a new version or your files are ready? Email me");

  // Opted in again, then off with the unsubscribe page's button.
  await optIn(client).getByRole("button", { name: "Email me" }).click(); // opens the field (#465)
  await optIn(client).getByLabel("Email for new versions and files").fill(email);
  await optIn(client).getByRole("button", { name: "Email me" }).click();
  await expect(optIn(client)).toContainText(`At ${email}.`);
  const token = adminSql(`select notify_token from public.project_access where project_id = '${projectId}' and notify_email is not null`);
  await client.goto(`/unsubscribe/${token}`);
  await client.getByRole("button", { name: "Unsubscribe" }).click();
  await expect(client.getByText("You're unsubscribed. Your review link still works; you can ask for emails again on it.")).toBeVisible();
  await expect(client.getByRole("status").filter({ hasText: "You're unsubscribed." })).toBeFocused(); // the button is gone (#756)
  expect(addressOf(projectId)).toBe("");

  // Turn off on the card: opt in once more, then Turn off. Back on the link: welcome back, and Open (#619).
  await client.goto(sharePath);
  await client.getByRole("link", { name: "Open" }).click();
  await optIn(client).getByRole("button", { name: "Email me" }).click(); // opens the field (#465)
  await optIn(client).getByLabel("Email for new versions and files").fill(email);
  await optIn(client).getByRole("button", { name: "Email me" }).click();
  await optIn(client).getByRole("button", { name: "Turn off" }).click();
  await expect(optIn(client)).toContainText("Want an email when there's a new version or your files are ready? Email me");
  expect(addressOf(projectId)).toBe("");
  await ctx.close();
});
