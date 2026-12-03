"use server";

import { refresh } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { isUuid } from "@/lib/comment-rules";
import { parseVersionName, parseVersionOrder, reorderVersionsOutcome } from "@/lib/version-rules";
import { deleteVersionObject } from "@/lib/r2";
import { deletableKeys, deleteVersionOutcome, type DeleteVersionResult } from "@/lib/version-delete-rules";

// Make current (#90), Manage versions' Save (#131, #248) and its delete (#138), as Server Actions that save and call refresh() (ADR 0022,
// #395): the response carries the re-rendered page, so the player, the track sheet and the dialog all show the
// database's current version, names and order. The playing <audio> keeps playing through it (#393).
//
// Server Actions are public endpoints and their arguments are untrusted. Each checks the session and validates its input
// with the `version-rules.ts` checks the routes used; RLS and reorder_versions decide who may (studio members only), and
// these only turn their refusals into messages. Next checks the Origin.

export type VersionResult = { ok: true } | { ok: false; error: string };

const BAD = { ok: false as const, error: "Invalid request." };
const ENDED = { ok: false as const, error: "Your session ended. Sign in again." };
type Supabase = Awaited<ReturnType<typeof createClient>>;

/** Makes `versionId` the song's current one. RLS hides other studios' songs; the composite FK refuses another song's version. */
async function setCurrent(supabase: Supabase, songId: string, versionId: string): Promise<VersionResult> {
  const { data, error } = await supabase.from("songs").update({ current_version_id: versionId }).eq("id", songId).select("id");
  // No row: not this user's song (RLS hides it or refuses the update). 23503: not this song's version.
  // 42501: no update privilege at all. All look the same, so nothing leaks about other studios' songs.
  if ((!error && data.length === 0) || error?.code === "23503" || error?.code === "42501") {
    return { ok: false, error: "You can't change this song's current version." };
  }
  if (error) {
    console.error("setCurrent:", error.code, error.message);
    return { ok: false, error: "Couldn't change the current version. Try again." };
  }
  return { ok: true };
}

/** Make current from the player (#90): `{ songId, versionId }`. */
export async function makeCurrent(input: unknown): Promise<VersionResult> {
  const { songId, versionId } = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  if (typeof songId !== "string" || !isUuid(songId) || typeof versionId !== "string" || !isUuid(versionId)) return BAD;
  if (!(await getSessionUser())) return ENDED;
  const r = await setCurrent(await createClient(), songId, versionId);
  if (r.ok) refresh();
  return r;
}

/**
 * Manage versions' Save: `{ songId, names?: { versionId, name }[], versionIds?: string[], currentId?: string }`. Saves
 * the renames, then the whole order (top first), then the current version, and stops at the first refusal. What was
 * saved before it stays saved, and the message says so.
 */
export async function saveVersions(input: unknown): Promise<VersionResult> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return BAD;
  const { songId, names = [], versionIds, currentId } = input as Record<string, unknown>;
  if (typeof songId !== "string" || !isUuid(songId)) return BAD;
  if (!Array.isArray(names) || names.length > 500) return BAD;
  const renames: { id: string; name: string }[] = [];
  for (const n of names) {
    const id = typeof n === "object" && n !== null ? (n as Record<string, unknown>).versionId : null;
    if (typeof id !== "string" || !isUuid(id)) return BAD;
    const name = parseVersionName(n);
    if (!name.ok) return name;
    renames.push({ id, name: name.value });
  }
  const order = versionIds === undefined ? null : parseVersionOrder({ versionIds });
  if (order && !order.ok) return BAD;
  if (currentId !== undefined && (typeof currentId !== "string" || !isUuid(currentId))) return BAD;
  if (!(await getSessionUser())) return ENDED;

  const supabase = await createClient();
  let saved = false;
  const stop = (r: VersionResult) => {
    if (!saved) return r;
    refresh();
    return r.ok ? r : { ok: false as const, error: `Some changes are saved, but: ${r.error}` };
  };

  // A plain update through RLS (#131): the members-only update policy and the column grant (name only) decide who may and
  // what, and the CHECK refuses an empty or over-long name, whatever the request says.
  for (const { id, name } of renames) {
    const { data, error } = await supabase.from("mix_versions").update({ name }).eq("id", id).eq("song_id", songId).select("id");
    if (error?.code === "23514") return stop({ ok: false, error: "A version needs a name of 1 to 200 characters." });
    if (error) {
      if (error.code !== "42501") console.error("saveVersions: rename:", error.code, error.message);
      return stop({ ok: false, error: "Couldn't rename this version. Reload and try again." });
    }
    // RLS hides a version the user can't change: no row back means not theirs (or gone).
    if (!data.length) return stop({ ok: false, error: "This version isn't yours to rename, or it was deleted." });
    saved = true;
  }

  // reorder_versions (#248) refuses non-members and a list that isn't exactly the track's versions (a dialog opened
  // before an upload or a delete).
  if (order) {
    const { error } = await supabase.rpc("reorder_versions", { song_id: songId, version_ids: order.value });
    if (error && error.code !== "42501" && error.code !== "22023") console.error("saveVersions: order:", error.code, error.message);
    const r = reorderVersionsOutcome(error);
    if (!r.ok) return stop(r);
    saved = true;
  }

  if (typeof currentId === "string") {
    const r = await setCurrent(supabase, songId, currentId);
    if (!r.ok) return stop(r);
    saved = true;
  }
  return stop({ ok: true });
}

/**
 * Delete one version (#138, ADR 0016): `{ versionId }`. delete_version locks the song, deletes the row (members only;
 * comments, the review log and a track's only version refuse it) and returns it. Database first, then R2, and only keys
 * inside the returned row's own song folder. If R2 fails, the version stays deleted and its audio waits for the sweep (#134).
 */
export async function deleteVersion(input: unknown): Promise<DeleteVersionResult> {
  const { versionId } = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  if (typeof versionId !== "string" || !isUuid(versionId)) return BAD;
  if (!(await getSessionUser())) return ENDED;

  const { data, error } = await (await createClient()).rpc("delete_version", { version_id: versionId });
  if (error && !["42501", "23503", "MX422"].includes(error.code)) console.error("deleteVersion:", error.code, error.message);
  const row = !error && data && typeof data === "object" && !Array.isArray(data)
    ? (data as { workspace_id: string; song_id: string; object_key: string; playback_object_key?: string | null })
    : null;

  let r2: { ok: boolean } | null = null;
  if (row) {
    // An AIFF's playback copy goes with it (ADR 0021, #305), only at the key its original implies.
    const keys = deletableKeys(row);
    if (!keys) {
      console.error("deleteVersion: key outside its song folder, not deleted from storage:", row.object_key, row.playback_object_key);
    } else {
      try {
        await Promise.all(keys.map((k) => deleteVersionObject(k)));
        r2 = { ok: true };
      } catch (e) {
        console.error("deleteVersion: R2 delete failed for", keys, e);
        r2 = { ok: false };
      }
    }
    refresh();
  }
  return deleteVersionOutcome({ error: error ?? null, row }, r2);
}
