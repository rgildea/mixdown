import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { messagesTo, newLink, requestMagicLink } from "./mailpit";
import { adminInvite, adminInviteAndCreate, adminSql, adminUserExists, localAdmin, publicAuth, sessionUserId } from "./tamper";

// Invite-only, enforced by the database (ADR 0004). Inviting = allowlist + create the account in one
// step (npm run invite). The login form never creates accounts.

const unique = (tag: string) => `${tag}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.test`;

test("an invited person signs in and gets their own studio", async ({ page }) => {
  const email = unique("invited");
  await adminInviteAndCreate(email);
  await page.goto(await requestMagicLink(page, email));
  await expect(page).toHaveURL("/welcome"); // the beta Terms first (#734, welcome.spec.ts)
  await page.getByRole("button", { name: "Agree and continue" }).click();
  await expect(page).toHaveURL("/projects");
  await expect(page.getByRole("banner")).toContainText(email);
  await expect(page.getByText(/No projects yet/)).toBeVisible();
});

/** Runs `npm run invite` (scripts/invite.mjs) against the local stack and returns what it printed. */
const runInvite = (email: string) =>
  execFileSync("node", ["scripts/invite.mjs", email], { cwd: path.resolve(__dirname, "../../.."), encoding: "utf8" });
const ids = async (email: string) => new Set((await messagesTo(email)).map((m) => m.ID));

test("npm run invite emails a sign-in link, again until the first sign-in, then never (#733)", async ({ page, browser }) => {
  const email = unique("emailed");
  expect(runInvite(email)).toContain("invite email sent");
  const first = await newLink(email, new Set());
  expect((await messagesTo(email)).map((m) => m.Subject)).toEqual(["Ryan invited you to the Mixdown beta"]);

  // Not signed in yet: running it again sends a fresh link (Supabase allows one email a second per user).
  const seen = await ids(email);
  await new Promise((r) => setTimeout(r, 1_100));
  expect(runInvite(email)).toContain("invite email sent again");
  const second = await newLink(email, seen);
  expect(second).not.toBe(first);

  await page.goto(second);
  await expect(page).toHaveURL("/welcome"); // signed in, at the beta Terms step (#734)

  // The invite's words were for those two sends only: the login form's email is the plain sign-in one.
  const before = await ids(email);
  await new Promise((r) => setTimeout(r, 1_100));
  const elsewhere = await browser.newPage(); // signed out, like another device
  await requestMagicLink(elsewhere, email);
  await elsewhere.close();
  expect((await messagesTo(email)).filter((m) => !before.has(m.ID)).map((m) => m.Subject)).toEqual(["Your Mixdown sign-in link"]);

  // Signed in once: nothing is sent, and the script says where to get a link.
  const after = await ids(email);
  expect(runInvite(email)).toContain("has signed in before");
  expect(await messagesTo(email)).toHaveLength(after.size);
});

test("an account without a studio lands on the home page signed in, never on an engineer's page, and an invite gives it one (#1007)", async ({ page }) => {
  // As a client account will be (#434): permanent, with no studio.
  const email = unique("no-studio");
  await adminInviteAndCreate(email);
  const studios = () =>
    adminSql(`select count(*) from public.workspace_members m join auth.users u on u.id = m.user_id where u.email = '${email}'`);
  adminSql(`delete from public.workspaces w using public.workspace_members m, auth.users u
    where m.workspace_id = w.id and u.id = m.user_id and u.email = '${email}'`);
  expect(studios()).toBe("0");

  // Signing in, and every engineer page after it: the form, not a redirect loop and not the page.
  const link = await requestMagicLink(page, email);
  await page.goto(link);
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("main")).toContainText(`You're signed in as ${email}.`);
  await expect(page.getByRole("main").getByRole("link", { name: "Sign in" })).toHaveCount(0);
  for (const path of ["/projects", "/projects/archived", "/profile", "/welcome", "/login"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByLabel("Email")).toBeVisible();
  }
  // Still signed in, as a client: the home page has their own menu, not the engineer's account links.
  expect(await sessionUserId(page.context())).not.toBeNull();
  await page.goto("/");
  await expect(page.getByRole("banner").getByRole("button", { name: "Account" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Account" })).toHaveCount(0);

  expect(runInvite(email)).toContain("has signed in before");
  expect(studios()).toBe("1");
  await page.goto("/projects");
  await expect(page).toHaveURL("/welcome"); // an engineer now: the beta Terms first (#734)
  runInvite(email);
  expect(studios()).toBe("1");
});

test("a preview branch's seed makes an account that signs in with a magic link (#757)", async ({ page }) => {
  const email = unique("preview-seed");
  const seed = readFileSync(path.resolve(__dirname, "../../../supabase/seed-preview-invite.sql"), "utf8");
  // One transaction, so the secret (its name is unique) is never left behind and parallel copies wait for each other.
  adminSql(`begin;
    select vault.create_secret('${email}', 'preview_invite_email');
    ${seed}
    delete from vault.secrets where name = 'preview_invite_email';
    commit;`);
  await page.goto(await requestMagicLink(page, email));
  await expect(page).toHaveURL("/welcome"); // signed in, at the beta Terms step (#734)
});

test("an uninvited email gets the same message but no account and no email", async ({ page }) => {
  const email = unique("uninvited");
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send magic link" }).click();
  // The form answers only once Supabase has (or hasn't) made the account and sent the email: no wait (#447).
  await expect(page.getByRole("status")).toContainText(email);
  expect(await messagesTo(email)).toHaveLength(0);
  expect(await adminUserExists(email)).toBe(false);
});

test("the login form never creates accounts, even for an allowlisted email", async ({ page }) => {
  const email = unique("allowlisted-only");
  await adminInvite(email); // allowlisted but no account: a state `npm run invite` never leaves behind
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send magic link" }).click();
  // The form answers only once Supabase has (or hasn't) made the account and sent the email: no wait (#447).
  await expect(page.getByRole("status")).toContainText(email);
  expect(await adminUserExists(email)).toBe(false);
});

test("invites are case-insensitive", async ({ page }) => {
  const email = unique("MixedCase").replace("example", "Example");
  await adminInviteAndCreate(email.toLowerCase());
  await page.goto(await requestMagicLink(page, email.toLowerCase()));
  await expect(page).toHaveURL("/welcome"); // signed in, at the beta Terms step (#734)
});

// ---------- Attacks against the public auth API (anyone has the anon key) ----------
test.describe("public auth API can't be used to get around invites", () => {
  const post = (path: string, body: unknown, token?: string, method = "POST") => {
    const { auth, anon } = publicAuth();
    return fetch(`${auth}${path}`, {
      method,
      headers: { apikey: anon, "content-type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    }).then(async (r) => ({ status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> }));
  };
  const passwordLogin = (email: string, password: string) => post("/token?grant_type=password", { email, password });

  test("signing up an invited person's email with a password doesn't hijack their account", async () => {
    const email = unique("victim");
    runInvite(email); // the real invite (#733), and before the person has used its link
    const signup = await post("/signup", { email, password: "attacker-pass-123" });
    expect(signup.json.access_token).toBeUndefined();
    const login = await passwordLogin(email, "attacker-pass-123");
    expect(login.json.access_token).toBeUndefined();
  });

  test("signing up an account whose email isn't confirmed yet gives no session (#1007)", async () => {
    const email = unique("unconfirmed");
    await adminInvite(email);
    const { url, key } = localAdmin();
    const made = await fetch(`${url}/auth/v1/admin/users`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ email, email_confirm: false }), // a state `npm run invite` never leaves behind (#733)
    });
    expect(made.ok).toBe(true);
    const signup = await post("/signup", { email, password: "attacker-pass-123" });
    expect(signup.json.access_token).toBeUndefined();
    const login = await passwordLogin(email, "attacker-pass-123");
    expect(login.json.access_token).toBeUndefined();
    expect(adminSql(`select email_confirmed_at is null from auth.users where email = '${email}'`)).toBe("t");
  });

  test("a stranger can't sign up with a password", async () => {
    const email = unique("stranger");
    const signup = await post("/signup", { email, password: "attacker-pass-123" });
    expect(signup.json.access_token).toBeUndefined();
    expect(await adminUserExists(email)).toBe(false);
  });

  test("a stranger can't create an account through the OTP endpoint", async () => {
    const email = unique("otp-stranger");
    await post("/otp", { email, create_user: true });
    expect(await adminUserExists(email)).toBe(false);
  });

  test("an anonymous session can't take over an invited email", async () => {
    const email = unique("anon-target");
    await adminInvite(email); // allowlisted, no account yet: the riskiest state
    const anon = await post("/signup", {});
    expect(anon.json.access_token, "anonymous sign-in should work").toBeTruthy();
    const token = anon.json.access_token as string;
    const update = await post("/user", { email }, token, "PUT");
    expect(update.json.email ?? "").not.toBe(email);
    expect(await adminUserExists(email)).toBe(false);
  });
});
