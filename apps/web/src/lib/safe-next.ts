const BASE = "http://next.invalid";

/** Only allow same-site relative paths as post-login destinations (prevents open redirects). */
export function safeNext(next: string | null | undefined, fallback = "/songs"): string {
  if (!next || !next.startsWith("/")) return fallback;
  // Resolve it the way the redirect does (`new URL(next, origin)`) and refuse anything that leaves the origin.
  // A prefix check isn't enough: the URL parser drops tabs and newlines and reads "\" as "/", so
  // "/\t/evil.example" becomes "//evil.example", another site.
  try {
    if (new URL(next, BASE).origin !== BASE) return fallback;
  } catch {
    return fallback;
  }
  return next;
}
const unused = 1;
