import type { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { isSameOriginJson } from "@/lib/same-origin";
import { isUuid } from "@/lib/comment-rules";
import { getReviewStatus, type ReviewResult } from "@/lib/reviews";

// POST /api/projects/:projectId/review/withdraw { actionId }: withdraw one approval (ADR 0020). withdraw_approval
// (security definer) allows only the guest who approved (with a live grant) or a studio member of the song.

const json = (body: ReviewResult, status = 200) => Response.json(body, { status });

export async function POST(request: NextRequest, ctx: RouteContext<"/api/projects/[projectId]/review/withdraw">) {
  if (!isSameOriginJson(request)) return json({ ok: false, error: "Invalid request." }, 403);
  const { projectId } = await ctx.params;
  const body = (await request.json().catch(() => null)) as { actionId?: unknown } | null;
  const actionId = typeof body?.actionId === "string" ? body.actionId : "";
  if (!isUuid(projectId) || !isUuid(actionId)) return json({ ok: false, error: "Invalid request." }, 400);
  const user = await getSessionUser();
  if (!user) return json({ ok: false, error: "Your session ended. Open the share link again." }, 401);

  const supabase = await createClient();
  const { error } = await supabase.rpc("withdraw_approval", { p_action_id: actionId });
  if (error) {
    if (error.code === "42501") return json({ ok: false, error: "You can't withdraw this approval." }, 403);
    if (error.code === "22023") return json({ ok: false, error: "That approval is already withdrawn." }, 409);
    console.error("POST /api/projects/:id/review/withdraw:", error.code, error.message);
    return json({ ok: false, error: "Couldn't withdraw. Try again." }, 500);
  }
  return json({ ok: true, status: await getReviewStatus(projectId).catch(() => []) });
}
