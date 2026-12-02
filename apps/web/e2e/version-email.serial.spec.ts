import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { wav } from "./share";
import { newProject, TRACK_URL } from "./projects";
import { adminSql } from "./tamper";
import { DEV, DEV2 } from "./users";

// New-version emails to the studio (ADR 0014 point 9, #286, approved mockup 286-email), end to end against Mailpit.
// Serial: it drains the whole outbox, clears the send log and briefly makes DEV2 a member of DEV's studio. The
// 10-minute quiet hold is skipped by backdating this project's rows; locally pg_cron never calls the drain (no
// email_drain_url), so the test calls it itself with the local key from .env.example.

const MAILPIT = process.env.MAILPIT_URL ?? "http://127.0.0.1:55324";
const KEY = "local-dev-email-worker-key";
type Message = { ID: string; Subject: string; Text: string; HTML: string };

async function mailTo(email: string, subjectHas: string): Promise<Message[]> {
  const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${email}" subject:"${subjectHas}"`)}`);
  const list = ((await res.json()) as { messages?: { ID: string }[] }).messages ?? [];
  return Promise.all(list.map(async (m) => (await (await fetch(`${MAILPIT}/api/v1/message/${m.ID}`)).json()) as Message));
}

async function addTrack(page: Page, projectPath: string, title: string) {
  await page.goto(`${projectPath}/tracks/new`);
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Mix").setInputFiles({ name: `${title}.wav`, mimeType: "audio/wav", buffer: wav(4) });
  await page.getByRole("button", { name: "Add track and upload" }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 30_000 });
}

const member = (sql: "insert" | "delete") =>
  sql === "insert"
    ? `insert into public.workspace_members (workspace_id, user_id, role)
         select m.workspace_id, (select id from auth.users where email = '${DEV2}'), 'member'
         from public.workspace_members m join auth.users u on u.id = m.user_id where u.email = '${DEV}' and m.role <> 'member'`
    : `delete from public.workspace_members where role = 'member' and user_id = (select id from auth.users where email = '${DEV2}')`;

test("an album upload emails the other studio member once, naming every track, and not the uploader", async ({ page }) => {
  test.slow(); // two uploads and a drain
  const stamp = Date.now();
  const title = `Mail versions ${stamp}`;
  const a = `Headlights ${stamp}`;
  const b = `Overpass ${stamp}`;
  await signIn(page, DEV);
  const projectPath = await newProject(page, title);
  const projectId = projectPath.split("/").pop()!;

  // Nothing else in the outbox may go out in this test (rows from earlier tests and runs).
  adminSql(`update private.email_outbox set sent_at = now(), last_error = 'e2e' where sent_at is null;
            delete from private.email_sends;`);
  adminSql(member("insert"));
  try {
    await addTrack(page, projectPath, a);
    await addTrack(page, projectPath, b);
    // One row per upload, for DEV2 only: DEV uploaded them.
    expect(adminSql(`select string_agg(u.email, ',') from private.email_outbox o join auth.users u on u.id = o.recipient_user_id
                     where o.project_id = '${projectId}' and o.kind = 'version_uploaded' and o.sent_at is null`)).toBe(`${DEV2},${DEV2}`);

    // Past the quiet hold, one drain sends one email for both tracks.
    adminSql(`update private.email_outbox set created_at = now() - interval '11 minutes' where project_id = '${projectId}' and sent_at is null`);
    expect((await page.request.post("/api/email/drain", { headers: { "x-email-worker-key": KEY }, data: {} })).status()).toBe(202);
    await expect.poll(async () => (await mailTo(DEV2, title)).length, { timeout: 20_000 }).toBe(1);
    const [mail] = await mailTo(DEV2, title);
    expect(mail.Subject).toMatch(new RegExp(`^${title}: 2 new versions from \\S`));
    expect(mail.Text).toContain(`2 new versions in ${title}`);
    expect(mail.Text).toContain(`01 ${a}  v1 · New track`);
    expect(mail.Text).toContain(`02 ${b}  v1 · New track`);
    expect(mail.Text).toMatch(new RegExp(`Open ${title} \\(sign-in needed\\):\\r?\\n\\S+/projects/${projectId}(\\s|$)`));
    for (const body of [mail.Text, mail.HTML]) {
      expect(body).not.toMatch(/\/s\/|\/review\/|X-Amz-|127\.0\.0\.1:55340|r2\.cloudflarestorage/);
    }
    expect(await mailTo(DEV, title)).toHaveLength(0);
    expect(adminSql(`select count(*) from private.email_outbox where project_id = '${projectId}' and sent_at is null`)).toBe("0");
  } finally {
    adminSql(member("delete"));
  }
});
