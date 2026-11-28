import type { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { isSameOriginJson } from "@/lib/same-origin";
import { isUuid } from "@/lib/comment-rules";
import { parseVersionOrder, reorderVersionsOutcome, type ReorderVersionsResult } from "@/lib/version-rules";

// PUT /api/songs/:songId/order (#248, ADR 0016): `{ versionIds }`, the track's whole version list, top first. A Route
// Handler, not a Server Action (#72), so a public endpoint: it checks the origin and the session, then calls
// public.reorder_versions with the user's session. The database decides who may (members only) and refuses a list
// that isn't exactly the track's versions (a dialog opened before an upload or a delete).

const json = (body: ReorderVersionsResult, status = 200) => Response.json(body, { status });
const BAD = { ok: false as const, error: "Invalid request." };

export async function PUT(request: NextRequest, ctx: RouteContext<"/api/songs/[songId]/order">) {
  if (!isSameOriginJson(request)) return json(BAD, 403);
  const { songId } = await ctx.params;
  if (!isUuid(songId)) return json(BAD, 400);
  const user = await getSessionUser();
  if (!user) return json({ ok: false, error: "Your session ended. Sign in again." }, 401);
  const parsed = parseVersionOrder(await request.json().catch(() => null));
  if (!parsed.ok) return json(BAD, 400);

  const supabase = await createClient();
  const { error } = await supabase.rpc("reorder_versions", { song_id: songId, version_ids: parsed.value });
  if (error && error.code !== "42501" && error.code !== "22023") {
    console.error("PUT /api/songs/:id/order:", error.code, error.message);
  }
  const { status, body } = reorderVersionsOutcome(error);
  return json(body, status);
}
