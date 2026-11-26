import type { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { isSameOriginJson } from "@/lib/same-origin";
import { deleteSongObjects } from "@/lib/r2";
import { isUuid } from "@/lib/comment-rules";
import { songPrefix } from "@/lib/song-delete-rules";
import { deleteProjectOutcome, parseProjectDetails, type DeleteProjectResult } from "@/lib/project-rules";

// /api/projects/:projectId (ADR 0017, #199). Route Handlers, not Server Actions (#72). Public endpoints: each checks
// the origin and the session, then writes through RLS (members of the project's workspace only; anyone else changes
// nothing). Ids and storage prefixes come from rows the database returned, never from the request.

type PatchResult = { ok: true } | { ok: false; error: string };
const json = <T,>(body: T, status = 200) => Response.json(body, { status });
const BAD = { ok: false as const, error: "Invalid request." };

/** Edit details: title, artist (projects) and client (project_studio_notes). */
export async function PATCH(request: NextRequest, ctx: RouteContext<"/api/projects/[projectId]">) {
  if (!isSameOriginJson(request)) return json<PatchResult>(BAD, 403);
  const { projectId } = await ctx.params;
  if (!isUuid(projectId)) return json<PatchResult>(BAD, 400);
  const user = await getSessionUser();
  if (!user) return json<PatchResult>({ ok: false, error: "Your session ended. Sign in again." }, 401);
  const parsed = parseProjectDetails(await request.json().catch(() => null));
  if (!parsed.ok) return json<PatchResult>({ ok: false, error: parsed.error }, 400);
  const { title, artist, clientName } = parsed.value;

  const supabase = await createClient();
  const { data, error } = await supabase.from("projects").update({ title, artist }).eq("id", projectId).select("id");
  if (error) console.error("PATCH /api/projects/:id:", error.code, error.message);
  if (error) return json<PatchResult>({ ok: false, error: "Couldn't save. Try again." }, 500);
  if (!data.length) return json<PatchResult>({ ok: false, error: "You can't edit this project." }, 403);

  const notes = await supabase.from("project_studio_notes").update({ client_name: clientName }).eq("project_id", projectId);
  if (notes.error) {
    console.error("PATCH /api/projects/:id notes:", notes.error.code, notes.error.message);
    return json<PatchResult>({ ok: false, error: "Saved the title and artist, but not the client. Try again." }, 500);
  }
  return json<PatchResult>({ ok: true });
}

/**
 * Delete a project and every song in it (ADR 0017, amending ADR 0016): read the song ids through RLS, delete the
 * project (the songs, versions, comments, links and notes cascade), then each song's audio in R2. A song added
 * between the read and the delete leaves orphans for the sweep (#134), never a reachable song.
 */
export async function DELETE(request: NextRequest, ctx: RouteContext<"/api/projects/[projectId]">) {
  if (!isSameOriginJson(request)) return json<DeleteProjectResult>(BAD, 403);
  const { projectId } = await ctx.params;
  if (!isUuid(projectId)) return json<DeleteProjectResult>(BAD, 400);
  const user = await getSessionUser();
  if (!user) return json<DeleteProjectResult>({ ok: false, error: "Your session ended. Sign in again." }, 401);

  const supabase = await createClient();
  // Without the song ids the audio couldn't be cleaned up after the cascade, so stop before deleting anything.
  const { data: songs, error: readError } = await supabase.from("songs").select("id").eq("project_id", projectId);
  if (readError) {
    console.error("DELETE /api/projects/:id: song read failed:", readError.code, readError.message);
    return json(deleteProjectOutcome({ row: null, error: true }, null).body, 500);
  }
  const { data, error } = await supabase.from("projects").delete().eq("id", projectId).select("id, workspace_id, title");
  if (error) console.error("DELETE /api/projects/:id:", error.code, error.message);
  const row = data?.[0] ?? null;

  let r2: { ok: boolean } | null = null;
  if (row) {
    const results = await Promise.allSettled(
      (songs ?? []).map((s) => deleteSongObjects(songPrefix({ workspace_id: row.workspace_id, id: s.id }))),
    );
    const failed = results.filter((r) => r.status === "rejected");
    if (failed.length) console.error("DELETE /api/projects/:id: R2 cleanup failed for", failed.length, "song(s) of", row.id);
    r2 = { ok: failed.length === 0 };
  }
  const { status, body } = deleteProjectOutcome({ row, error: Boolean(error) }, r2);
  return json(body, status);
}
