// What Supabase Auth's Send Email hook sends us, and how we know it's really Supabase (ADR 0035 points 9 to 12, #976).
// Also which email to send: a link for the login form, a code for a client (#434, ADR 0034). Pure, so unit/send-email-hook-rules.spec.ts covers it.
import { createHmac, timingSafeEqual } from "node:crypto";
import { CLIENT_SIGN_IN_PATH } from "./client-code-rules";

/** The parts of the hook's body we use. */
export type SignInEmailRequest = {
  /** `new_email`: the address a guest wants to register, while `email` is still empty. */
  user: { id: string; email: string; new_email?: string; user_metadata: { invite?: boolean | null } };
  email_data: { email_action_type: string; token: string; token_hash: string; redirect_to: string };
};

/** What to send, and to whom. */
export type SignInEmail = { to: string } & ({ kind: "link"; url: string } | { kind: "code"; code: string });

/**
 * The email for a request, or null for a kind we don't use. A guest registering gets a code, never a link. So does
 * anyone who asked on a review link's page, an engineer too: their return address there is `CLIENT_SIGN_IN_PATH`.
 */
export function signInEmailFor({ user, email_data: { email_action_type, token, token_hash, redirect_to } }: SignInEmailRequest): SignInEmail | null {
  if (email_action_type === "email_change" && !user.email && user.new_email) return { kind: "code", to: user.new_email, code: token };
  if (email_action_type !== "magiclink") return null;
  return new URL(redirect_to).pathname === CLIENT_SIGN_IN_PATH
    ? { kind: "code", to: user.email, code: token }
    : { kind: "link", to: user.email, url: signInLink(redirect_to, token_hash) };
}

/** How far the signature's time may be from ours, so a copied request can't be sent again later. */
const MAX_AGE_S = 5 * 60;

/**
 * Did Supabase sign this body? Standard Webhooks: an HMAC of id, time and body. `secret` is as the dashboard shows it
 * (`v1,whsec_…`).
 */
export function hookSignatureOk(secret: string, headers: Headers, body: string, now: number): boolean {
  const id = headers.get("webhook-id");
  const time = headers.get("webhook-timestamp");
  const signatures = headers.get("webhook-signature");
  if (!id || !time || !signatures) return false;
  // Not `> MAX_AGE_S`: a time that isn't a number gives NaN, which must be refused.
  if (!(Math.abs(now / 1000 - Number(time)) <= MAX_AGE_S)) return false;
  const key = Buffer.from(secret.replace(/^v1,whsec_/, ""), "base64");
  const expected = Buffer.from(`v1,${createHmac("sha256", key).update(`${id}.${time}.${body}`).digest("base64")}`);
  // Several signatures, separated by spaces, while the secret is being changed.
  return signatures.split(" ").some((s) => {
    const given = Buffer.from(s);
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

/** The link in the email: always our callback page (ADR 0009), on the site Supabase allowed the redirect to. */
export function signInLink(redirectTo: string, tokenHash: string): string {
  const url = new URL("/auth/callback", redirectTo);
  url.search = new URLSearchParams({ token_hash: tokenHash, type: "email" }).toString();
  return url.toString();
}
