import { getSessionUser } from "@/lib/auth";
import { isUuid } from "@/lib/comment-rules";
import { createClient } from "@/lib/supabase/server";

/**
 * Records that a client's review page opened (#727, ADR 0033): record_link_open marks the caller's own live link, and
 * does nothing for a studio member or a link that is no longer live. A route, not a Server Action: the browser runs
 * those one at a time, so this would hold up a client's first comment.
 */
export async function POST(_request: Request, { params }: RouteContext<"/api/review/[projectId]/opened">) {
  const { projectId } = await params;
  if (!isUuid(projectId)) return new Response(null, { status: 404 });
  if (!(await getSessionUser())) return new Response(null, { status: 401 });
  const { error } = await (await createClient()).rpc("record_link_open", { p_project_id: projectId });
  if (error) {
    console.error("record_link_open:", error.code, error.message);
    return new Response(null, { status: 500 });
  }
  return new Response(null, { status: 204 });
}
