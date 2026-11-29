import type { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { isSameOriginJson } from "@/lib/same-origin";
import { isUuid } from "@/lib/comment-rules";
import { songIds, parseReview, STALE_VERSION } from "@/lib/review-rules";
import { getReviewStatus, type ReviewResult } from "@/lib/reviews";

// POST /api/projects/:projectId/review: submit a review (ADR 0020, #93). A Route Handler, not a Server Action, so
// the page (and the playing <audio>) isn't re-rendered (#72). Public endpoint: it needs a session, and submit_review
// (security definer) decides who may submit: a guest with a live grant on the project, never a studio member.
// Answers with the project's fresh status so the sheet can update in place.

const json = (body: ReviewResult, status = 200) => Response.json(body, { status });

export async function POST(request: NextRequest, ctx: RouteContext<"/api/projects/[projectId]/review">) {
  if (!isSameOriginJson(request)) return json({ ok: false, error: "Invalid request." }, 403);
  const { projectId } = await ctx.params;
  if (!isUuid(projectId)) return json({ ok: false, error: "Invalid request." }, 400);
  const user = await getSessionUser();
  if (!user) return json({ ok: false, error: "Your session ended. Open the share link again." }, 401);
  const parsed = parseReview(await request.json().catch(() => null));
  if (!parsed.ok) return json({ ok: false, error: parsed.error }, 400);
  const { verdicts, note, name } = parsed.value;

  const supabase = await createClient();
  const { error } = await supabase.rpc("submit_review", {
    p_project_id: projectId,
    p_verdicts: verdicts.map((v) => ({ song_id: v.songId, version_id: v.versionId, verdict: v.verdict })),
    p_note: note ?? "",
    p_display_name: name,
  });
  if (error) {
    if (error.code === STALE_VERSION) {
      return json({ ok: false, error: "A track has a new mix since you opened the page, so nothing was sent.", staleSongId: error.details ?? undefined }, 409);
    }
    if (error.code === "42501") {
      return json({ ok: false, error: "You can't review this project any more. Ask the engineer for a new link." }, 403);
    }
    if (error.code === "22023") return json({ ok: false, error: `${error.message}.`, unexplained: songIds(error.details) }, 400);
    console.error("POST /api/projects/:id/review:", error.code, error.message);
    return json({ ok: false, error: "Couldn't send your review. Try again." }, 500);
  }

  // Remember the name for comments and the next review. Best effort: the review is saved.
  if (user.is_anonymous && user.user_metadata?.display_name !== name) {
    const { error: nameError } = await supabase.auth.updateUser({ data: { display_name: name } });
    if (nameError) console.error("POST /api/projects/:id/review: saving display name:", nameError.message);
  }
  return json({ ok: true, status: await getReviewStatus(projectId).catch(() => []) }, 201);
}
