import type { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { isSameOriginJson } from "@/lib/same-origin";
import { deleteVersionObject } from "@/lib/r2";
import { isUuid } from "@/lib/comment-rules";
import { deletableKeys, deleteVersionOutcome, type DeleteVersionResult } from "@/lib/version-delete-rules";
import { parseVersionName } from "@/lib/version-rules";

// DELETE /api/mixes/:versionId (#138, ADR 0016): delete one version of a track. A Route Handler, not a Server Action
// (#72), and a public endpoint: it checks the origin and the session, then calls delete_version through RLS, which
// locks the song, deletes the row (members only; comments, the review log and a track's only version refuse it) and
// returns the row's key. Database first, then R2, and only a key inside the returned row's own song folder. If R2
// fails, the version stays deleted and its audio waits for the sweep (#134).

const json = (body: DeleteVersionResult, status = 200) => Response.json(body, { status });

export async function DELETE(request: NextRequest, ctx: RouteContext<"/api/mixes/[versionId]">) {
  if (!isSameOriginJson(request)) return json({ ok: false, error: "Invalid request." }, 403);
  const { versionId } = await ctx.params;
  if (!isUuid(versionId)) return json({ ok: false, error: "Invalid request." }, 400);
  const user = await getSessionUser();
  if (!user) return json({ ok: false, error: "Your session ended. Sign in again." }, 401);

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("delete_version", { version_id: versionId });
  if (error && !["42501", "23503", "MX422"].includes(error.code)) console.error("DELETE /api/mixes/:id:", error.code, error.message);
  const row = !error && data && typeof data === "object" && !Array.isArray(data)
    ? (data as { workspace_id: string; song_id: string; object_key: string; playback_object_key?: string | null })
    : null;

  let r2: { ok: boolean } | null = null;
  if (row) {
    // An AIFF's playback copy goes with it (ADR 0021, #305), only at the key its original implies.
    const keys = deletableKeys(row);
    if (!keys) {
      console.error("DELETE /api/mixes/:id: key outside its song folder, not deleted from storage:", row.object_key, row.playback_object_key);
    } else {
      try {
        await Promise.all(keys.map((k) => deleteVersionObject(k)));
        r2 = { ok: true };
      } catch (e) {
        console.error("DELETE /api/mixes/:id: R2 delete failed for", keys, e);
        r2 = { ok: false };
      }
    }
  }
  const { status, body } = deleteVersionOutcome({ error: error ?? null, row }, r2);
  return json(body, status);
}

// PATCH /api/mixes/:versionId (#131, ADR 0016): rename a version. The name is what everyone sees; the file name stays as
// uploaded. A plain update through RLS: the members-only update policy and the column grant (name only) decide who may
// and what, and the CHECK refuses an empty or over-long name, whatever the request says.
type RenameResult = { ok: true } | { ok: false; error: string };

export async function PATCH(request: NextRequest, ctx: RouteContext<"/api/mixes/[versionId]">) {
  const out = (body: RenameResult, status = 200) => Response.json(body, { status });
  if (!isSameOriginJson(request)) return out({ ok: false, error: "Invalid request." }, 403);
  const { versionId } = await ctx.params;
  if (!isUuid(versionId)) return out({ ok: false, error: "Invalid request." }, 400);
  const parsed = parseVersionName(await request.json().catch(() => null));
  if (!parsed.ok) return out(parsed, 400);
  const user = await getSessionUser();
  if (!user) return out({ ok: false, error: "Your session ended. Sign in again." }, 401);

  const supabase = await createClient();
  const { data, error } = await supabase.from("mix_versions").update({ name: parsed.value }).eq("id", versionId).select("id");
  if (error?.code === "23514") return out({ ok: false, error: "A version needs a name of 1 to 200 characters." }, 400);
  if (error) {
    if (error.code !== "42501") console.error("PATCH /api/mixes/:id:", error.code, error.message);
    return out({ ok: false, error: "Couldn't rename this version. Reload and try again." }, error.code === "42501" ? 403 : 500);
  }
  // RLS hides a version the user can't change: no row back means not theirs (or gone).
  if (!data?.length) return out({ ok: false, error: "This version isn't yours to rename, or it was deleted." }, 403);
  return out({ ok: true });
}
