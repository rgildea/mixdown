import type { NextRequest } from "next/server";

/**
 * CSRF check for the Route Handlers the mix page posts to with fetch (#72). The browser's Origin names the host
 * the request was sent to, as Server Actions check it. Compare with the Host header (or the proxy's
 * x-forwarded-host), not `nextUrl.origin`: outside Vercel that's the server's configured hostname, so 127.0.0.1,
 * a LAN IP or a reverse proxy would be refused. Callers also require a JSON content type, so a cross-site form
 * can't post and a cross-site fetch needs a preflight.
 */
export function isSameOriginJson(request: NextRequest): boolean {
  if (!request.headers.get("content-type")?.startsWith("application/json")) return false;
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const host = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || request.headers.get("host");
  try {
    return host !== null && new URL(origin).host === host;
  } catch {
    return false;
  }
}
