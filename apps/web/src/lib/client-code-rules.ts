// The code a client types to register or sign in (#434, ADR 0034 points 5 to 8). Pure: unit/client-code-rules.spec.ts.

/**
 * The return address a review link's page gives Supabase with its request. Nobody is ever sent there: it tells our
 * server to email a code and not the login form's link (lib/send-email-hook-rules.ts).
 */
export const CLIENT_SIGN_IN_PATH = "/s";

/** How long a code works (Supabase's email OTP expiry, `otp_expiry` in supabase/config.toml). */
export const CODE_LASTS_MS = 60 * 60 * 1000;

/** The code as Supabase wants it, from what was typed or pasted ("4827 1093"), or null when it isn't 8 digits. */
export function parseCode(typed: string): string | null {
  const digits = typed.replace(/[\s-]/g, "");
  return /^\d{8}$/.test(digits) ? digits : null;
}

/**
 * A code that was sent and not typed yet. `type` is Supabase's name for it: `email_change` registers the guest who
 * asked, `email` signs in to the account that has the address. `offer`: it was asked for on the card after a review
 * (#1008) of that project, with whether they also want its emails. A reload brings the card back there, and only there.
 */
export type PendingCode = { email: string; type: "email_change" | "email"; sentAt: number; offer?: { projectId: string; updates: boolean } };

/** Reads a stored PendingCode back; null when there's none, it isn't one, or its code no longer works. */
export function readPendingCode(raw: string | null, now: number): PendingCode | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Partial<PendingCode> | null;
    if (typeof p?.email !== "string" || (p.type !== "email_change" && p.type !== "email") || typeof p.sentAt !== "number") return null;
    if (now - p.sentAt >= CODE_LASTS_MS) return null;
    return { email: p.email, type: p.type, sentAt: p.sentAt, ...(p.offer && { offer: { projectId: p.offer.projectId, updates: p.offer.updates } }) };
  } catch {
    return null;
  }
}

type AuthFailure = { status?: number; code?: string };

/** What to say when asking for a code failed. The page never says whether an address has an account. */
export function sendCodeError({ status, code }: AuthFailure): string {
  // Supabase's own limits have a code (over_…); our allowances (#976), refused through its hook, don't.
  if (status === 429) {
    return code?.startsWith("over_")
      ? "Too many attempts. Wait a minute and try again."
      : "Too many codes were sent. Use the last one, or try again later.";
  }
  if (code === "captcha_failed") {
    return "We couldn't check your browser. Turn off any ad or content blocker for this page and try again, or open the link in another browser.";
  }
  if (code === "validation_failed" || code === "email_address_invalid") return "Enter a valid email address.";
  return "We couldn't send the email. Try again in a minute.";
}

/** What to say when a typed code was refused. */
export function typeCodeError({ status, code }: AuthFailure): string {
  if (status === 429) return "Too many attempts. Wait a minute and try again.";
  if (code === "otp_expired") return "That code doesn't work. Check it, or send a new one.";
  // No answer, or one from something in front of the server.
  if (!status || status === 502 || status === 503 || status === 504) return "Couldn't reach the server. Try again.";
  if (status >= 500) return "That didn't work. Try again, or send a new code.";
  // Refused: another guest registered the address first, say, and a new code then signs in to that account (#1008).
  return "That code didn't work. Send a new one.";
}
