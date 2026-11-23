import type { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { isSameOriginJson } from "@/lib/same-origin";
import { checkCommentChange, COMMENT_COLUMNS, isUuid, type CommentResult } from "@/lib/comment-rules";

// PATCH /api/comments/:id { action: "edit", body } | { action: "resolve" } | { action: "reopen" }
// DELETE /api/comments/:id
// ADR 0013 (#121, #122, #115). Route Handlers, not Server Actions, so the playing mix isn't re-rendered (#72).
// Public endpoints: each checks the origin and the session, then calls the comment's definer function with the
// user's session. The functions decide who may (author with access; the studio for delete and resolve), and
// refuse everything else with 42501, the same as for a comment that doesn't exist.

const NOT_ALLOWED = "You can't change this comment any more. It may have been deleted, or your link was revoked.";

type DeleteResult = { ok: true } | { ok: false; error: string };
const json = (body: CommentResult | DeleteResult, status = 200) => Response.json(body, { status });

/** The origin, session and id checks both methods share. Returns an error response, or null to go on. */
async function refuse(request: NextRequest, id: string): Promise<Response | null> {
  if (!isSameOriginJson(request)) return json({ ok: false, error: "Invalid request." }, 403);
  if (!isUuid(id)) return json({ ok: false, error: "Invalid request." }, 400);
  if (!(await getSessionUser())) return json({ ok: false, error: "Your session ended. Open the link again." }, 401);
  return null;
}

export async function PATCH(request: NextRequest, ctx: RouteContext<"/api/comments/[id]">) {
  const { id } = await ctx.params;
  const refused = await refuse(request, id);
  if (refused) return refused;

  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return json({ ok: false, error: "Invalid request." }, 400);
  }
  const change = checkCommentChange(input);
  if ("error" in change) return json({ ok: false, error: change.error }, 400);

  const supabase = await createClient();
  const call =
    change.action === "edit"
      ? supabase.rpc("edit_comment", { comment_id: id, new_body: change.body })
      : supabase.rpc(change.action === "resolve" ? "resolve_comment" : "reopen_comment", { comment_id: id });
  const { data, error } = await call.select(COMMENT_COLUMNS).single();
  if (error) {
    if (error.code === "42501") return json({ ok: false, error: NOT_ALLOWED }, 403);
    // 23514: the body check (the route checked it too, so only a race with a rule change gets here).
    if (error.code === "23514") return json({ ok: false, error: "Write a comment first." }, 400);
    console.error("PATCH /api/comments/:id:", error.code, error.message);
    return json({ ok: false, error: "Couldn't save the change. Try again." }, 500);
  }
  return json({ ok: true, comment: data });
}

export async function DELETE(request: NextRequest, ctx: RouteContext<"/api/comments/[id]">) {
  const { id } = await ctx.params;
  const refused = await refuse(request, id);
  if (refused) return refused;

  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_comment", { comment_id: id }).select("id").single();
  if (error) {
    if (error.code === "42501") return json({ ok: false, error: NOT_ALLOWED }, 403);
    console.error("DELETE /api/comments/:id:", error.code, error.message);
    return json({ ok: false, error: "Couldn't delete the comment. Try again." }, 500);
  }
  return json({ ok: true });
}
