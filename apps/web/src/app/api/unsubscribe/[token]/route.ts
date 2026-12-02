import { createClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";
import { isUuid } from "@/lib/comment-rules";
import type { Database } from "@/lib/database.types";

// One-click unsubscribe (RFC 8058) for a client's new-version email (#262, ADR 0014 point 10): the List-Unsubscribe
// header points here, and the mail app POSTs `List-Unsubscribe=One-Click` with no cookies. Only POST clears the address;
// a GET (a link scanner, a person opening the URL) is refused and changes nothing. The token is the only credential.

export async function POST(_request: Request, ctx: RouteContext<"/api/unsubscribe/[token]">) {
  const { token } = await ctx.params;
  if (!isUuid(token)) return new Response(null, { status: 404 });
  // No session, ever: the function is open to anon and acts only on the token's own grant.
  const db = createClient<Database>(env.supabaseUrl(), env.supabaseAnonKey(), { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await db.rpc("unsubscribe_version_email", { p_token: token });
  if (error) {
    console.error("POST /api/unsubscribe:", error.code, error.message);
    return new Response(null, { status: 500 });
  }
  // A token that no longer matches has nothing left to stop: still a success for the mail app.
  return new Response(null, { status: 200 });
}

export function GET() {
  return new Response("Use the Unsubscribe button in the email.", { status: 405, headers: { Allow: "POST" } });
}
