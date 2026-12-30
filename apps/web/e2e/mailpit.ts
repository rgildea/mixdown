// Minimal Mailpit API client: https://mailpit.axllent.org/docs/api-v1/
import { expect, type Cookie, type Page } from "@playwright/test";
import { adminSql, lastMagicLink, sessionIsLive } from "./tamper";

const MAILPIT = process.env.MAILPIT_URL ?? "http://127.0.0.1:55324";
const MIN_GAP_MS = 1_100; // Supabase allows one email per user per second (auth.email.max_frequency)

type Summary = { ID: string; Subject: string; To: { Address: string }[] };

export async function messagesTo(email: string): Promise<Summary[]> {
  const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`);
  return ((await res.json()) as { messages: Summary[] }).messages ?? [];
}

/**
 * Waits for an email to `email` that isn't in `seenIds` and returns its sign-in link.
 * Waits up to 20s: the first email after a fresh stack start can be slow.
 * Uses message IDs, not timestamps: on macOS, Docker's VM clock can drift from the host's
 * (e.g. after sleep), so comparing Mailpit's `Created` with the test's clock is unreliable.
 */
export async function newLink(email: string, seenIds: Set<string>, timeoutMs = 20_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const fresh = (await messagesTo(email)).find((m) => !seenIds.has(m.ID));
    if (fresh) {
      const msg = (await (await fetch(`${MAILPIT}/api/v1/message/${fresh.ID}`)).json()) as { HTML: string };
      const href = [...msg.HTML.matchAll(/href="([^"]+)"/g)]
        .map((m) => m[1].replaceAll("&amp;", "&"))
        .find((h) => h.includes("/auth/callback?token_hash="));
      if (href) return href;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`No sign-in email arrived for ${email}`);
}

/** Submits the login form for `email` and returns the magic link from the resulting email. */
export async function requestMagicLink(page: Page, email: string, path = "/login"): Promise<string> {
  const wait = (lastMagicLink.get(email) ?? 0) + MIN_GAP_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));

  // Tests ask for far more links than our daily allowances let through (#976), so start from none sent. The test of the
  // limits has rows of its own (auth.spec.ts), which other workers must leave alone.
  clearSentEmails();
  await page.goto(path);
  await page.getByLabel("Email").fill(email);
  const seenIds = new Set((await messagesTo(email)).map((m) => m.ID));
  lastMagicLink.set(email, Date.now());
  await page.getByRole("button", { name: "Send magic link" }).click();
  await expect(page.getByRole("status")).toContainText(email);
  return newLink(email, seenIds);
}

/** Session cookies from each user's first sign-in in this worker (one worker = one module instance). */
const savedSessions = new Map<string, Cookie[]>();
const SESSION = /^sb-.+-auth-token/;

/**
 * Signs `page` in as `email`. The first call per user in a worker goes through the real magic-link flow
 * (email, Mailpit, /auth/callback); later calls reuse that session's cookies, which saves an email round
 * trip per test (#163). A saved session that Supabase no longer accepts (a test signed that user out,
 * which ends all of their sessions) is dropped, and the real flow runs again. Tests OF the sign-in flow
 * use `requestMagicLink`.
 */
export async function signIn(page: Page, email: string) {
  const ctx = page.context();
  const saved = savedSessions.get(email);
  if (saved && (await sessionIsLive(saved))) {
    await ctx.clearCookies({ name: SESSION }); // drop any other session (e.g. an anonymous client's) first
    await ctx.addCookies(saved);
    await page.goto("/projects");
    await expect(page).toHaveURL("/projects");
    return;
  }
  savedSessions.delete(email);
  await page.goto(await requestMagicLink(page, email));
  await expect(page).toHaveURL("/projects");
  savedSessions.set(email, (await ctx.cookies()).filter((c) => SESSION.test(c.name)));
}

/** Waits for an email to `email` that isn't in `seenIds` and returns the 8-digit code in it, having checked it holds no link (#434). */
export async function newCode(email: string, seenIds: Set<string>): Promise<string> {
  let fresh: Summary | undefined;
  await expect
    .poll(async () => (fresh = (await messagesTo(email)).find((m) => !seenIds.has(m.ID)))?.Subject, { timeout: 20_000 })
    .toBe("Your Mixdown code");
  const msg = (await (await fetch(`${MAILPIT}/api/v1/message/${fresh!.ID}`)).json()) as { HTML: string; Text: string };
  expect(msg.HTML + msg.Text).not.toMatch(/href|https?:/);
  return /\b\d{8}\b/.exec(msg.Text)![0];
}

/** Forgets the sign-in emails and codes sent so far, which would use up the day's allowances (#976). The rows of the tests about the limits stay. */
export const clearSentEmails = () => adminSql("delete from private.sign_in_emails where recipient_email not like 'at-limit-%'");
