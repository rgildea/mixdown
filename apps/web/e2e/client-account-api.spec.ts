import { expect, test } from "@playwright/test";
import { clearSentEmails, messagesTo, newCode } from "./mailpit";
import { adminInviteAndCreate, adminSql, adminUserExists, localAdmin, publicAuth } from "./tamper";

// Attacks on client accounts through the public API, with the anon key anyone has (#434, ADR 0034 points 3 to 6).
// "Confirm email" off, which this stack can't switch to, is in supabase/tests/database/client_accounts.test.sql.
test.describe.configure({ mode: "parallel" });

const newAddress = () => `api-client-${crypto.randomUUID()}@example.test`;

async function call(url: string, body: unknown, token?: string, method = "POST") {
  const { anon } = publicAuth();
  const r = await fetch(url, {
    method,
    headers: { apikey: anon, "content-type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: r.status, json: ((await r.json().catch(() => null)) ?? {}) as Record<string, unknown> };
}
const auth = (path: string, body: unknown, token?: string, method?: string) => call(`${publicAuth().auth}${path}`, body, token, method);
const rpc = (fn: string, body: unknown, token: string) => call(`${localAdmin().url}/rest/v1/rpc/${fn}`, body, token);

/** A guest's token, and their id. */
async function guest() {
  const { json } = await auth("/signup", {});
  return { token: json.access_token as string, id: (json.user as { id: string }).id };
}

/** A guest who asked for a code to `email`. */
async function guestWithCode(email: string) {
  const g = await guest();
  clearSentEmails();
  expect((await auth("/user", { email }, g.token, "PUT")).status).toBe(200);
  return { ...g, code: await newCode(email, new Set()) };
}

/** A registered client. */
async function client(email: string) {
  const g = await guestWithCode(email);
  const { status, json } = await auth("/verify", { type: "email_change", email, token: g.code });
  expect(status).toBe(200);
  return { id: g.id, token: json.access_token as string };
}

const account = (id: string) =>
  adminSql(`select coalesce(email, '') || '|' || is_anonymous || '|' || (coalesce(encrypted_password, '') <> '') from auth.users where id = '${id}'`);

test("a guest with a code waiting can't become permanent without typing it", async () => {
  const email = newAddress();
  const g = await guestWithCode(email);
  const wrong = g.code === "12345678" ? "12345679" : "12345678";
  await auth("/verify", { type: "email_change", email, token: wrong });
  await auth("/user", { email }, g.token, "PUT");
  await auth("/user", { password: "attacker-pass-123" }, g.token, "PUT");
  await auth("/user", { email, password: "attacker-pass-123" }, g.token, "PUT");
  await auth("/signup", { email, password: "attacker-pass-123" }, g.token);
  await auth("/otp", { email, create_user: true });
  expect(account(g.id)).toBe("|true|false");
  expect(await adminUserExists(email)).toBe(false);
});

test("a client has no password and keeps one address", async () => {
  const email = newAddress();
  const c = await client(email);
  expect(account(c.id)).toBe(`${email}|false|false`);
  const other = newAddress();
  expect((await auth("/user", { password: "client-pass-123" }, c.token, "PUT")).status).not.toBe(200);
  expect((await auth("/user", { email: other }, c.token, "PUT")).status).not.toBe(200);
  expect(account(c.id)).toBe(`${email}|false|false`);
  expect(await messagesTo(other)).toHaveLength(0);
  expect((await auth("/token?grant_type=password", { email, password: "client-pass-123" })).json.access_token).toBeUndefined();
});

test("both codes count toward the clients' share, and past it no email goes out", async () => {
  const email = `at-limit-${crypto.randomUUID()}@example.test`;
  const sent = () => adminSql(`select count(*) filter (where not engineer) || '/' || count(*) from private.sign_in_emails where recipient_email = '${email}'`);
  try {
    const c = await client(email);
    expect(sent()).toBe("1/1");
    const seen = new Set((await messagesTo(email)).map((m) => m.ID));
    const otp = () => {
      clearSentEmails();
      return auth(`/otp?redirect_to=${encodeURIComponent("http://localhost:3000/s")}`, { email, create_user: false });
    };
    await new Promise((r) => setTimeout(r, 1_100)); // one email a second per user on the local stack
    expect((await otp()).status).toBe(200);
    await newCode(email, seen);
    expect(sent()).toBe("2/2");
    adminSql(`insert into private.sign_in_emails (engineer, recipient_email, user_id) values (false, '${email}', '${c.id}')`);
    await new Promise((r) => setTimeout(r, 1_100));
    expect((await otp()).status).toBe(429);
    expect(await messagesTo(email)).toHaveLength(2);
  } finally {
    adminSql(`delete from private.sign_in_emails where recipient_email = '${email}'`);
  }
});

test("only a client can delete an account here, and only their own", async () => {
  const g = await guest();
  expect((await rpc("delete_client_account", {}, g.token)).json.code).toBe("42501");
  const { anon } = publicAuth();
  expect((await rpc("delete_client_account", {}, anon)).json.code).toBe("42501");
  const [mine, theirs] = [await client(newAddress()), await client(newAddress())];
  expect((await rpc("delete_client_account", {}, mine.token)).status).toBe(204);
  expect(account(mine.id)).toBe("");
  expect(account(theirs.id)).toMatch(/\|false\|false$/);
});

test("a guest's work moves only with the secret their own session got, once, and only to an account", async () => {
  const [g, bystander, c, other] = [await guest(), await guest(), await client(newAddress()), await client(newAddress())];
  const engineer = `engineer-${crypto.randomUUID()}@example.test`;
  await adminInviteAndCreate(engineer);
  const [projectId, linkId] = [crypto.randomUUID(), crypto.randomUUID()];
  adminSql(`insert into public.projects (id, workspace_id, created_by, title)
    select '${projectId}', m.workspace_id, m.user_id, 'Low Tide' from public.workspace_members m join auth.users u on u.id = m.user_id
    where u.email = '${engineer}'`);
  adminSql(`insert into public.share_links (id, project_id, token, created_by)
    select '${linkId}', id, encode(extensions.gen_random_bytes(32), 'hex'), created_by from public.projects where id = '${projectId}'`);
  adminSql(`insert into public.project_access (project_id, user_id, share_link_id) values ('${projectId}', '${g.id}', '${linkId}')`);
  const holder = () => adminSql(`select user_id from public.project_access where project_id = '${projectId}'`);

  expect((await rpc("start_guest_handoff", {}, c.token)).json.code).toBe("42501");
  const { anon } = publicAuth();
  expect((await rpc("start_guest_handoff", {}, anon)).json.code).toBe("42501");
  const started = await fetch(`${localAdmin().url}/rest/v1/rpc/start_guest_handoff`, {
    method: "POST",
    headers: { apikey: anon, "content-type": "application/json", Authorization: `Bearer ${g.token}` },
  });
  const secret = (await started.json()) as string;
  const finish = async (token: string, p_secret: string) => {
    const r = await fetch(`${localAdmin().url}/rest/v1/rpc/finish_guest_handoff`, {
      method: "POST",
      headers: { apikey: anon, "content-type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ p_secret }),
    });
    return (await r.json()) as unknown;
  };
  expect(await finish(bystander.token, secret)).toMatchObject({ code: "42501" });
  expect(await finish(anon, secret)).toMatchObject({ code: "42501" });
  for (const guess of [g.id, secret.slice(0, -1), ""]) expect(await finish(other.token, guess)).toBe(false);
  expect(holder()).toBe(g.id);
  expect(await finish(c.token, secret)).toBe(true);
  expect(holder()).toBe(c.id);
  expect(await finish(other.token, secret)).toBe(false);
  expect(holder()).toBe(c.id);
});
