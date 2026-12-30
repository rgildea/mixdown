"use server";

import { cookies, headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { safeNext } from "@/lib/safe-next";
import { pickSignInOrigin } from "@/lib/site-url-rules";
import { NEXT_COOKIE, NEXT_COOKIE_OPTIONS } from "@/lib/auth-next";

export type LoginState = { status: "idle" | "sent" | "error"; message?: string; email?: string };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function sendMagicLink(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const next = safeNext(String(formData.get("next") ?? ""));
  if (!EMAIL_RE.test(email)) {
    return { status: "error", message: "Enter a valid email address.", email };
  }

  // Supabase only honours the origin if it matches the Redirect URLs allowlist.
  const origin = pickSignInOrigin(
    {
      VERCEL_ENV: process.env.VERCEL_ENV,
      VERCEL_BRANCH_URL: process.env.VERCEL_BRANCH_URL,
      NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
    },
    (await headers()).get("origin"),
  );

  // The redirect URL must be exactly /auth/callback: the email template appends ?token_hash=…
  // (ADR 0009). The post-login destination travels in a cookie instead. If the link is opened
  // on another device the cookie is missing and the callback falls back to /projects.
  (await cookies()).set(NEXT_COOKIE, next, NEXT_COOKIE_OPTIONS);

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: {
      // Never create accounts here: accounts are created when someone is invited (npm run invite),
      // so there's no invited-but-unregistered window to claim (ADR 0004, PR #50 review).
      shouldCreateUser: false,
      emailRedirectTo: `${origin}/auth/callback`,
      // From the page's check (ADR 0035, #23). Supabase verifies it, and a token works once: never check it here.
      captchaToken: String(formData.get("captcha") ?? "") || undefined,
    },
  });

  // Unknown emails get an error from Supabase. Show the same message either way so the form doesn't
  // reveal who has an account. Rate limits are the exception worth surfacing.
  if (error?.status === 429) {
    // Supabase's own limits have a code (over_…); our allowances (#976), refused through its hook, don't.
    const message = error.code?.startsWith("over_")
      ? "Too many attempts. Wait a minute and try again."
      : "Too many sign-in emails. Use the last one we sent, or try again later.";
    return { status: "error", message, email };
  }
  if (error?.code === "captcha_failed") {
    console.warn("signInWithOtp:", error.status, error.code, error.message);
    const message =
      "We couldn't check your browser. Turn off any ad or content blocker for this page and try again, or sign in from another browser.";
    return { status: "error", message, email };
  }
  // Our own server sends the email (#976), so a failure is ours to say. When our server is
  // down or too slow, Supabase answers 422 with a hook_… code. An unknown address is a 422 too, with another code.
  if (error && ((error.status ?? 500) >= 500 || error.code?.startsWith("hook_"))) {
    console.error("signInWithOtp:", error.status, error.code, error.message);
    return { status: "error", message: "We couldn't send the email. Try again in a minute.", email };
  }
  if (error) console.warn("signInWithOtp:", error.status, error.code);

  return { status: "sent", email };
}
