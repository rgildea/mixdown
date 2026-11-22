/**
 * Picks the public base URL of the app from the environment (no request headers, ADR 0005).
 * Pure so it can be tested; `siteUrl()` in `site-url.ts` is the server-only entry point.
 * 1. Vercel preview builds: VERCEL_URL, this deployment's own URL (set by Vercel, not by the request),
 *    so testers aren't sent to production (#108). NEXT_PUBLIC_SITE_URL is the production URL there too.
 * 2. NEXT_PUBLIC_SITE_URL, if set (inlined at build time).
 * 3. On Vercel: VERCEL_PROJECT_PRODUCTION_URL, the production domain Vercel provides at runtime,
 *    so a missing/placeholder variable can't produce a wrong link.
 * 4. localhost only in development. In production with neither, fail loudly instead of
 *    silently handing out a localhost link (which happened once).
 */
export type SiteUrlEnv = {
  NEXT_PUBLIC_SITE_URL?: string;
  VERCEL_ENV?: string;
  VERCEL_URL?: string;
  VERCEL_PROJECT_PRODUCTION_URL?: string;
  NODE_ENV?: string;
};

const trimSlash = (url: string) => url.replace(/\/$/, "");

export function pickSiteUrl(env: SiteUrlEnv): string {
  const deployment = env.VERCEL_URL?.trim();
  if (env.VERCEL_ENV === "preview" && deployment) return `https://${trimSlash(deployment)}`;

  const explicit = env.NEXT_PUBLIC_SITE_URL?.trim();
  if (explicit && !/localhost|127\.0\.0\.1/.test(explicit)) return trimSlash(explicit);

  const vercelProduction = env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (vercelProduction) return `https://${trimSlash(vercelProduction)}`;

  if (explicit) return trimSlash(explicit); // localhost value: fine off Vercel (local dev/tests)
  if (env.NODE_ENV !== "production") return "http://localhost:3000";
  throw new Error("No site URL configured: set NEXT_PUBLIC_SITE_URL to the app's public URL.");
}
