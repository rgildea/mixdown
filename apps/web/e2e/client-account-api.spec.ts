import { expect, test } from "@playwright/test";
import { clearSentEmails, messagesTo, newCode } from "./mailpit";
import { adminSql, adminUserExists, localAdmin, publicAuth } from "./tamper";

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
