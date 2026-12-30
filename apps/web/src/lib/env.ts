function required(name: string, value: string | undefined): string {
  if (!value) throw new Error(`Missing env var ${name}. See apps/web/.env.example.`);
  return value;
}

// NEXT_PUBLIC_* must be referenced literally so Next.js can inline them in the browser bundle.
export const env = {
  supabaseUrl: () => required("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL),
  supabaseAnonKey: () =>
    required("NEXT_PUBLIC_SUPABASE_ANON_KEY", process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
};

/** A server-only variable, by name. Throws when it's missing. */
export const serverEnv = (name: string) => required(name, process.env[name]);

/**
 * Turnstile's site key (public), or null where the captcha is off: everywhere but production (ADR 0035, #23). Read when
 * a page is served, and passed to its form.
 */
export const captchaKey = () => process.env.TURNSTILE_SITE_KEY || null;
