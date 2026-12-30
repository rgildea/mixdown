import "server-only";
import { createClient as createSupabase } from "@supabase/supabase-js";
import { sendEmail } from "@/lib/email";
import { renderSignInEmail } from "@/lib/email-templates";
import { env, serverEnv } from "@/lib/env";
import { signInLink, type SignInEmailRequest } from "@/lib/send-email-hook-rules";
import type { Database } from "@/lib/database.types";

/** What to tell Supabase, which passes a refusal on to whoever asked for the email. */
export type SignInEmailResult = { ok: true } | { ok: false; status: number; message: string };

/**
 * Sends one sign-in email for Supabase Auth, if it's a kind we use and the database lets it through (ADR 0035, #976).
 * Throws when it can't ask or can't send. The email stays counted then: the mail server may have taken it.
 */
export async function sendSignInEmail({ user, email_data }: SignInEmailRequest): Promise<SignInEmailResult> {
  // The sign-in link, which is also the invite (#733). #434 adds the clients' codes.
  if (email_data.email_action_type !== "magiclink") {
    console.warn("sign-in email refused, a kind we don't use:", email_data.email_action_type);
    return { ok: false, status: 403, message: "Mixdown doesn't send this kind of email" };
  }
  // No session, and never the service-role key: the function does nothing without our key.
  const db = createSupabase<Database>(env.supabaseUrl(), env.supabaseAnonKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: answer, error } = await db.rpc("count_sign_in_email", {
    p_key: serverEnv("SIGN_IN_EMAIL_KEY"),
    p_user_id: user.id,
    p_email: user.email,
  });
  if (error) throw new Error(`count_sign_in_email failed: ${error.code} ${error.message}`);
  if (answer === "address_limit" || answer === "total_limit") {
    // The day's shared allowance running out locks people out, so it's an error report (ADR 0031); one address isn't.
    if (answer === "total_limit") console.error("sign-in email refused: the day's allowance is used up");
    else console.warn("sign-in email refused: this address has had its share");
    return { ok: false, status: 429, message: "Too many sign-in emails" };
  }
  if (answer !== "send") throw new Error("count_sign_in_email refused our key: SIGN_IN_EMAIL_KEY and Vault's sign_in_email_key differ");

  const url = signInLink(email_data.redirect_to, email_data.token_hash);
  await sendEmail(user.email, renderSignInEmail({ email: user.email, invite: Boolean(user.user_metadata.invite) }, url));
  return { ok: true };
}
