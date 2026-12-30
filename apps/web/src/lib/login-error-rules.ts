/**
 * What the login form says when Supabase refused to send a link, or null to answer as if it was sent. Pure:
 * unit/login-error-rules.spec.ts.
 *
 * Unknown emails get an error too (422). The form shows the same message either way so it doesn't reveal who has an
 * account; what isn't about the address is worth saying.
 */
export function loginError({ status = 500, code }: { status?: number; code?: string }): string | null {
  if (status === 429) {
    // Supabase's own limits have a code (over_…); our allowances (#976), refused through its hook, don't.
    return code?.startsWith("over_")
      ? "Too many attempts. Wait a minute and try again."
      : "Too many sign-in emails. Use the last one we sent, or try again later.";
  }
  if (code === "captcha_failed") {
    return "We couldn't check your browser. Turn off any ad or content blocker for this page and try again, or sign in from another browser.";
  }
  // Our own server sends the email (#976), so a failure is ours to say. When our server is down or too slow, Supabase
  // answers 422 with a hook_… code. An unknown address is a 422 too, with another code.
  if (status >= 500 || code?.startsWith("hook_")) return "We couldn't send the email. Try again in a minute.";
  return null;
}
