import type { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { isSameOriginJson } from "@/lib/same-origin";
import { isUuid } from "@/lib/comment-rules";
import { songIds, parseRecordedReview, STALE_VERSION } from "@/lib/review-rules";
import { getReviewStatus, type ReviewResult } from "@/lib/reviews";

// POST /api/projects/:projectId/review/record: a studio member records a review their client gave outside Mixdown
// (ADR 0020, #178). Public endpoint: record_review_for_client (security definer) allows only members of the project's
// studio and stores the caller as recorded_by. Answers with the project's fresh status.

const json = (body: ReviewResult, status = 200) => Response.json(body, { status });

export async function POST(request: NextRequest, ctx: RouteContext<"/api/projects/[projectId]/review/record">) {
  if (!isSameOriginJson(request)) return json({ ok: false, error: "Invalid request." }, 403);
  const { projectId } = await ctx.params;
  if (!isUuid(projectId)) return json({ ok: false, error: "Invalid request." }, 400);
  const user = await getSessionUser();
  if (!user || user.is_anonymous) return json({ ok: false, error: "Sign in to record a review." }, 401);
  const parsed = parseRecordedReview(await request.json().catch(() => null));
  if (!parsed.ok) return json({ ok: false, error: parsed.error }, 400);
  const { verdicts, note, name, arrivedVia } = parsed.value;

  const supabase = await createClient();
  const { error } = await supabase.rpc("record_review_for_client", {
    p_project_id: projectId,
    p_verdicts: verdicts.map((v) => ({ song_id: v.songId, version_id: v.versionId, verdict: v.verdict })),
    p_note: note ?? "",
    p_client_name: name,
    p_arrived_via: arrivedVia ?? "",
  });
  if (error) {
    if (error.code === STALE_VERSION) {
      return json({ ok: false, error: "A track has a new mix since you opened the page, so nothing was recorded.", staleSongId: error.details ?? undefined }, 409);
    }
    if (error.code === "42501") return json({ ok: false, error: "You can't record a review for this project." }, 403);
    if (error.code === "22023") return json({ ok: false, error: `${error.message}.`, unexplained: songIds(error.details) }, 400);
    console.error("POST /api/projects/:id/review/record:", error.code, error.message);
    return json({ ok: false, error: "Couldn't record the review. Try again." }, 500);
  }
  return json({ ok: true, status: await getReviewStatus(projectId).catch(() => []) }, 201);
}
