import { createServerClient } from "@supabase/ssr";
import { isAuthApiError, isAuthSessionMissingError } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import type { Database } from "@/lib/database.types";

const PROTECTED_PREFIXES = ["/songs", "/projects"];

/**
 * Refreshes the Supabase session cookie on every request and does *optimistic* redirects.
 * Real authorization happens in Server Components (the projects and songs layouts) and in Postgres RLS.
 */
export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient<Database>(env.supabaseUrl(), env.supabaseAnonKey(), {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options),
        );
        Object.entries(headers ?? {}).forEach(([key, value]) => response.headers.set(key, value));
      },
    },
  });

  // Don't put code between createServerClient and getClaims: it triggers the refresh.
  const { data } = await supabase.auth.getClaims();
  // Anonymous share-link clients (ADR 0005) have a session but are NOT signed in as engineers.
  const signedIn = Boolean(data?.claims?.sub) && !data?.claims?.is_anonymous;
  const { pathname, search } = request.nextUrl;

  const redirectTo = (path: string) => {
    const url = request.nextUrl.clone();
    url.pathname = path;
    url.search = path === "/login" ? `?next=${encodeURIComponent(pathname + search)}` : "";
    const redirect = NextResponse.redirect(url);
    // Keep any refreshed auth cookies on the redirect.
    response.cookies.getAll().forEach((cookie) => redirect.cookies.set(cookie));
    return redirect;
  };

  const isProtected = PROTECTED_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  if (isProtected && !signedIn) return redirectTo("/login");
  if (pathname === "/login" && signedIn) {
    // getClaims() only checks the JWT locally. Its session may have ended elsewhere (signed out on another device:
    // sign-out is global), and then pages' getUser() sends /projects back here: a redirect loop until the token
    // expires (#167). Ask Auth before bouncing a /login visit. For an ended session (`session_not_found`), getUser()
    // itself removes the session (AuthSessionMissingError); other rejections (e.g. a deleted user) are cleared here.
    const { data: userData, error } = await supabase.auth.getUser();
    if (userData.user && !userData.user.is_anonymous) return redirectTo("/projects");
    const rejected =
      isAuthSessionMissingError(error) || (isAuthApiError(error) && [401, 403, 404].includes(error.status ?? 0));
    if (rejected) {
      await supabase.auth.signOut({ scope: "local" }); // removes this browser's cookies only (via setAll)
    }
    return response;
  }

  return response;
}
