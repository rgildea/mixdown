import "server-only";
import { pickSiteUrl } from "./site-url-rules";

/** The public base URL of the app, for links we hand to other people (share links). See `pickSiteUrl`. */
export function siteUrl(): string {
  return pickSiteUrl({
    // Referenced literally: NEXT_PUBLIC_* is inlined at build time.
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
    VERCEL_ENV: process.env.VERCEL_ENV,
    VERCEL_URL: process.env.VERCEL_URL,
    VERCEL_PROJECT_PRODUCTION_URL: process.env.VERCEL_PROJECT_PRODUCTION_URL,
    NODE_ENV: process.env.NODE_ENV,
  });
}
