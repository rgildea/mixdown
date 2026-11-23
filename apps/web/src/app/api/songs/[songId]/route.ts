import type { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { isSameOriginJson } from "@/lib/same-origin";
import { deleteSongObjects } from "@/lib/r2";
import { isUuid } from "@/lib/comment-rules";
import { deleteSongOutcome, songPrefix, type DeleteSongResult } from "@/lib/song-delete-rules";

// DELETE /api/songs/:songId (ADR 0016, #25). A Route Handler, not a Server Action (#72). A public endpoint: it checks
// the origin and the session, then deletes the row through RLS (members of the song's workspace only; anyone else
// deletes nothing). Database first, then R2: the prefix comes from the deleted row's own columns, never the request.
// If R2 fails, the song stays deleted and the leftovers wait for the sweep (#134).

const json = (body: DeleteSongResult, status = 200) => Response.json(body, { status });

export async function DELETE(request: NextRequest, ctx: RouteContext<"/api/songs/[songId]">) {
  if (!isSameOriginJson(request)) return json({ ok: false, error: "Invalid request." }, 403);
  const { songId } = await ctx.params;
  if (!isUuid(songId)) return json({ ok: false, error: "Invalid request." }, 400);
  const user = await getSessionUser();
  if (!user) return json({ ok: false, error: "Your session ended. Sign in again." }, 401);

  const supabase = await createClient();
  const { data, error } = await supabase.from("songs").delete().eq("id", songId).select("id, workspace_id, title");
  if (error) console.error("DELETE /api/songs/:id:", error.code, error.message);
  const row = data?.[0] ?? null;

  let r2: { ok: boolean } | null = null;
  if (row) {
    try {
      await deleteSongObjects(songPrefix(row));
      r2 = { ok: true };
    } catch (e) {
      console.error("DELETE /api/songs/:id: R2 cleanup failed for", songPrefix(row), e);
      r2 = { ok: false };
    }
  }
  const { status, body } = deleteSongOutcome({ row, error: Boolean(error) }, r2);
  return json(body, status);
}
