import { expect, test } from "@playwright/test";
import { signIn } from "./mailpit";
import { clientPage, createProjectLink } from "./share";
import { adminAddVersion, adminCreateTrack, adminSql } from "./tamper";
import { DEV } from "./users";

// The studio's email about a withdrawn approval (#349, ADR 0014 point 14), end to end against Mailpit. Serial: it drains
// the whole outbox and clears the send log. Locally pg_cron never calls the drain, so the test calls it itself with the
// local key from .env.example. The window, who is emailed and what cancels it are pgTAP (withdrawn_approval_email).

const MAILPIT = process.env.MAILPIT_URL ?? "http://127.0.0.1:55324";
const KEY = "local-dev-email-worker-key";
type Message = { ID: string; Subject: string; Text: string; HTML: string };

async function mailTo(email: string, subject: string): Promise<Message[]> {
  const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${email}" subject:"${subject}"`)}`);
  const list = ((await res.json()) as { messages?: { ID: string }[] }).messages ?? [];
  return Promise.all(list.map(async (m) => (await (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`)).json()) as Message));
}

test("a client withdraws an approval, and the studio gets one email once the 10 minutes are up", async ({ page, browser }) => {
  const title = `Headlights ${Date.now()}`;
  await signIn(page, DEV);
  const track = await adminCreateTrack(DEV, title); // a project of the same name, with this one track
  await adminAddVersion(DEV, track.id, 1);
  await page.goto(`/projects/${track.project_id}`);
  const { sharePath } = await createProjectLink(page);
  const drain = async () => expect((await page.request.post("/api/email/drain", { headers: { "x-email-worker-key": KEY }, data: {} })).status()).toBe(202);
  const pending = () =>
    adminSql(`select count(*) from private.email_outbox where project_id = '${track.project_id}' and kind = 'approval_withdrawn' and sent_at is null`);

  // The client approves the only track, so the project is fully approved, then takes it back.
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);
  const verdict = client.getByTestId("verdict").filter({ hasText: `Your review of ${title}` });
  await verdict.getByRole("button", { name: "Approve", exact: true }).click();
  const bar = client.getByRole("region", { name: "Your review", exact: true });
  await bar.getByRole("button", { name: "Submit review" }).click();
  const send = client.getByRole("dialog", { name: "Send your review?" });
  await send.getByLabel("Your name").fill("J.M.");
  await send.getByRole("button", { name: "Send review" }).click();
  await expect(send).toBeHidden();
  // Nothing else may go out in this test: not the "all approved" email, nor rows from earlier tests.
  adminSql(`update private.email_outbox set sent_at = now(), last_error = 'e2e' where sent_at is null;
            delete from private.email_sends;`);
  // Withdrawing lives in Change (#624).
  await bar.getByRole("button", { name: "Change" }).click();
  await verdict.getByRole("button", { name: "Withdraw" }).click();
  const confirm = client.getByRole("dialog", { name: /^Withdraw your approval of / });
  await confirm.getByRole("button", { name: "Withdraw approval" }).click();
  await expect(confirm).toBeHidden();
  await expect.poll(pending).not.toBe("0");

  // Inside the window nothing goes; once it closes, one email does.
  const subject = `${title}: J.M. withdrew approval of ${title}`;
  await drain();
  await page.waitForTimeout(1_000); // the drain works after it has answered
  expect(await mailTo(DEV, subject)).toHaveLength(0);
  expect(pending()).not.toBe("0");
  adminSql(`update private.email_outbox set created_at = created_at - interval '11 minutes'
            where project_id = '${track.project_id}' and kind = 'approval_withdrawn'`);
  await drain();
  await expect.poll(async () => (await mailTo(DEV, subject)).length, { timeout: 20_000 }).toBe(1);
  const [mail] = await mailTo(DEV, subject);
  expect(mail.Subject).toBe(subject);
  expect(mail.Text).toContain(`${title} is no longer fully approved.`);
  expect(mail.Text).toContain(`01 ${title} v1 · Approval withdrawn · J.M.`);
  expect(mail.Text).toContain(`/projects/${track.project_id}`);
  for (const body of [mail.Text, mail.HTML]) expect(body).not.toMatch(/\/s\/|\/review\/|X-Amz-/);
  expect(pending()).toBe("0");
  await ctx.close();
});
