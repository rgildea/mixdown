import type { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { isSameOriginJson } from "@/lib/same-origin";
import { isUuid } from "@/lib/comment-rules";
import { parseTrackOrder, reorderTracksOutcome, type ReorderResult } from "@/lib/project-rules";

// PUT /api/projects/:projectId/order (#261, ADR 0016): `{ songIds }`, the project's whole running order. A Route
// Handler, not a Server Action (#72), so a public endpoint: it checks the origin and the session, then calls
// public.reorder_tracks with the user's session. The database decides who may (members only) and refuses a list that
// isn't exactly the project's tracks (a page loaded before a track was added or deleted).

const json = (body: ReorderResult, status = 200) => Response.json(body, { status });
const BAD = { ok: false as const, error: "Invalid request." };

export async function PUT(request: NextRequest, ctx: RouteContext<"/api/projects/[projectId]/order">) {
  if (!isSameOriginJson(request)) return json(BAD, 403);
  const { projectId } = await ctx.params;
  if (!isUuid(projectId)) return json(BAD, 400);
  const user = await getSessionUser();
  if (!user) return json({ ok: false, error: "Your session ended. Sign in again." }, 401);
  const parsed = parseTrackOrder(await request.json().catch(() => null));
  if (!parsed.ok) return json(BAD, 400);

  const supabase = await createClient();
  const { error } = await supabase.rpc("reorder_tracks", { project_id: projectId, song_ids: parsed.value });
  if (error && error.code !== "42501" && error.code !== "22023") {
    console.error("PUT /api/projects/:id/order:", error.code, error.message);
  }
  const { status, body } = reorderTracksOutcome(error);
  return json(body, status);
}
