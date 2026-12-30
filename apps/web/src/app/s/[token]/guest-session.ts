import "client-only";

import { isAuthApiError, isAuthSessionMissingError } from "@supabase/supabase-js";
import type { createClient } from "@/lib/supabase/client";

/**
 * Makes sure this browser has a session, a new guest's if it has none (ADR 0005), and returns what to say when it can't.
 * IN THE BROWSER, so Supabase's limit on guest sign-ins counts each visitor's own network. `captchaToken` is only asked
 * for a token when a guest is made (ADR 0035).
 *
 * getUser() checks the session with Supabase (getSession() only reads the cookie). Only a definite "no session" or "this
 * session/user is gone" (401/403, e.g. its anonymous user was cleaned up) replaces the session. Any other error
 * (offline, 5xx, 429) keeps it: dropping it would lose the client's earlier grants, or log an engineer out over a
 * network blip.
 */
export async function ensureSession(
  supabase: ReturnType<typeof createClient>,
  captchaToken: () => Promise<string | undefined>,
): Promise<string | null> {
  const { data, error: userError } = await supabase.auth.getUser();
  if (data.user) return null;
  const noSession = !userError || isAuthSessionMissingError(userError);
  const deadSession = isAuthApiError(userError) && (userError.status === 401 || userError.status === 403);
  if (!noSession && !deadSession) return "Couldn't reach the server. Try again.";
  if (deadSession) await supabase.auth.signOut({ scope: "local" });
  const { error } = await supabase.auth.signInAnonymously({ options: { captchaToken: await captchaToken() } });
  if (!error) return null;
  if (error.status === 429) return "Too many listening sessions were started from your network. Try again in a few minutes.";
  if (error.code === "captcha_failed") {
    return "We couldn't check your browser. Turn off any ad or content blocker for this page and try again, or open the link in another browser.";
  }
  return "Couldn't start your listening session. Try again.";
}
