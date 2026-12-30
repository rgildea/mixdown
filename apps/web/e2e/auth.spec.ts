import { expect, test } from "@playwright/test";
import { messagesTo, requestMagicLink } from "./mailpit";
import { adminInviteAndCreate, adminSql, publicAuth } from "./tamper";
import { DEV } from "./users";

const USER = DEV; // this worker's user (e2e/users.ts)

test("signed-out visitors are sent to login, keeping their destination", async ({ page }) => {
  await page.goto("/projects");
  await expect(page).toHaveURL("/login?next=%2Fprojects");
});

test("magic link signs in; sign out signs out", async ({ page }) => {
  await page.goto(await requestMagicLink(page, USER));
  await expect(page).toHaveURL("/projects");
  await expect(page.getByRole("banner")).toContainText(USER);

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/login");
  await page.goto("/projects");
  await expect(page).toHaveURL(/\/login/);
});

test("signing out on one device sends the other to login, not into a redirect loop (#167)", async ({ page, browser }) => {
  await page.goto(await requestMagicLink(page, USER));
  await expect(page).toHaveURL("/projects");
  // A second device holding the same session (as if signed in there too).
  const other = await browser.newContext();
  await other.addCookies(await page.context().cookies());
  const phone = await other.newPage();
  await phone.goto("/projects");
  await expect(phone).toHaveURL("/projects");

  await page.getByRole("button", { name: "Sign out" }).click(); // global: ends the other device's session too
  await expect(page).toHaveURL("/login");

  // Its JWT still verifies locally, but the session is gone: it lands on the login form, and its stale
  // auth cookies are cleared, so the next visit doesn't ask Auth again.
  await phone.goto("/projects");
  await expect(phone).toHaveURL(/\/login/);
  await expect(phone.getByLabel("Email")).toBeVisible();
  expect((await other.cookies()).filter((c) => /^sb-.+-auth-token/.test(c.name))).toEqual([]);
  await other.close();
});

test("the link works in a different browser (e.g. opened on a phone)", async ({ page, browser }) => {
  const link = await requestMagicLink(page, USER);
  const otherDevice = await browser.newContext(); // none of the requesting browser's cookies
  const phone = await otherDevice.newPage();
  await phone.goto(link);
  await expect(phone).toHaveURL("/projects");
  await expect(phone.getByRole("banner")).toContainText(USER);
  await otherDevice.close();
});

test("a used link can't be reused", async ({ page }) => {
  const link = await requestMagicLink(page, USER);
  await page.goto(link);
  await expect(page).toHaveURL("/projects");
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/login");

  await page.goto(link);
  await expect(page).toHaveURL("/login?error=link");
  // (getByRole("alert") also matches Next's #__next-route-announcer__)
  await expect(page.getByText("That sign-in link is invalid or has expired")).toBeVisible();
});

test("uninvited emails see the same message and get no email", async ({ page }) => {
  const stranger = `stranger-${Date.now()}@example.test`;
  await page.goto("/login");
  await page.getByLabel("Email").fill(stranger);
  await page.getByRole("button", { name: "Send magic link" }).click();
  // The form answers only once Supabase has (or hasn't) sent the email, and Mailpit stores it as it arrives: no wait (#447).
  await expect(page.getByRole("status")).toContainText(stranger);
  // The button that had focus is gone: focus moves to the confirmation, not the top of the page (#691).
  await expect(page.getByRole("status")).toBeFocused();
  expect(await messagesTo(stranger)).toHaveLength(0);
});

test("a malformed link shows a friendly error", async ({ page }) => {
  await page.goto("/auth/callback?code=not-a-real-code");
  await expect(page).toHaveURL("/login?error=link");
});

// #976, ADR 0035: our server decides on each sign-in email. The numbers are in sign_in_email_limits.test.sql.
test("an address that has had its share of sign-in emails gets no more, and the form says so", async ({ page }) => {
  const email = `at-limit-${crypto.randomUUID()}@example.test`;
  await adminInviteAndCreate(email);
  adminSql(`insert into private.sign_in_emails (engineer, recipient_email, user_id)
    select true, email, id from auth.users, generate_series(1, 5) where email = '${email}'`);
  try {
    await page.goto("/login");
    await page.getByLabel("Email").fill(email);
    await page.getByRole("button", { name: "Send magic link" }).click();
    await expect(page.getByText("Too many sign-in emails. Use the last one we sent, or try again later.")).toBeVisible();
    expect(await messagesTo(email)).toHaveLength(0);
  } finally {
    adminSql(`delete from private.sign_in_emails where recipient_email = '${email}'`);
  }
});

test("a kind of email the app doesn't use is refused", async () => {
  const email = `recover-${crypto.randomUUID()}@example.test`;
  await adminInviteAndCreate(email);
  const { auth, anon } = publicAuth();
  const res = await fetch(`${auth}/recover`, {
    method: "POST",
    headers: { apikey: anon, "content-type": "application/json" },
    body: JSON.stringify({ email }),
  });
  expect(res.status).toBe(403);
  expect(await messagesTo(email)).toHaveLength(0);
});

test("only Supabase can ask our server to send a sign-in email", async ({ request }) => {
  const res = await request.post("/api/auth/send-email", { data: { user: { email: DEV } } });
  expect(res.status()).toBe(401);
});
