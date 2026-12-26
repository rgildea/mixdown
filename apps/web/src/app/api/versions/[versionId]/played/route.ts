import { getSessionUser } from "@/lib/auth";
import { isUuid } from "@/lib/comment-rules";
import { createClient } from "@/lib/supabase/server";

/**
 * Adds the time a client just heard of a version to their total (#454, ADR 0033): record_version_play counts only the
 * caller's own live grant, and does nothing for a studio member or a link that is no longer live. A route, not a Server
 * Action: it has to go out as the page closes, and must not hold up a client's comment.
 */
export async function POST(request: Request, { params }: RouteContext<"/api/versions/[versionId]/played">) {
  const { versionId } = await params;
  if (!isUuid(versionId)) return new Response(null, { status: 404 });
  if (!(await getSessionUser())) return new Response(null, { status: 401 });
  const body = (await request.json().catch(() => null)) as { heardMs?: unknown } | null;
  const heardMs = body?.heardMs;
  if (typeof heardMs !== "number" || !Number.isInteger(heardMs)) return new Response(null, { status: 400 });
  const { error } = await (await createClient()).rpc("record_version_play", { p_version_id: versionId, p_heard_ms: heardMs });
  if (error) {
    // 22023: no time heard. 22003: more than an int holds.
    if (error.code === "22023" || error.code === "22003") return new Response(null, { status: 400 });
    console.error("record_version_play:", error.code, error.message);
    return new Response(null, { status: 500 });
  }
  return new Response(null, { status: 204 });
}
