import { createServerClient } from "@supabase/ssr";
import { isAuthApiError, isAuthSessionMissingError } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import type { Database } from "@/lib/database.types";
import { readStudio } from "@/lib/studio";

const PROTECTED_PREFIXES = ["/projects", "/welcome"];

/**
 * Refreshes the Supabase session cookie on every request and does *optimistic* redirects.
 * Real authorization happens in Server Components (the projects layout) and in Postgres RLS.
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
  // A guest without an account (ADR 0005) has a session but isn't signed in. This is the cheap check, from the token:
  // whether an account has a studio is a database read, left to the pages (getCurrentUser) and to /login below.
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
    // Only an engineer goes on. An account without a studio stays here: the pages sent it, and would again (#1007).
    if (userData.user && (await readStudio(supabase, userData.user))) return redirectTo("/projects");
    const rejected =
      isAuthSessionMissingError(error) || (isAuthApiError(error) && [401, 403, 404].includes(error.status ?? 0));
    if (rejected) {
      await supabase.auth.signOut({ scope: "local" }); // removes this browser's cookies only (via setAll)
    }
    return response;
  }

  return response;
}
