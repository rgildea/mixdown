// What Supabase Auth's Send Email hook sends us, and how we know it's really Supabase (ADR 0035 points 9 to 12, #976).
// Pure, so unit/send-email-hook-rules.spec.ts covers it.
import { createHmac, timingSafeEqual } from "node:crypto";

/** The parts of the hook's body we use. */
export type SignInEmailRequest = {
  user: { id: string; email: string; user_metadata: { invite?: boolean | null } };
  email_data: { email_action_type: string; token_hash: string; redirect_to: string };
};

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
