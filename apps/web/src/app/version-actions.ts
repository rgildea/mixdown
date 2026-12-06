"use server";

import { refresh } from "next/cache";
import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { isUuid } from "@/lib/comment-rules";
import { parseVersionName, parseVersionOrder, reorderVersionsOutcome } from "@/lib/version-rules";
import { deleteVersionObject } from "@/lib/r2";
import { pokeAudioWorker } from "@/lib/audio-worker-poke";
import { PREVIEW_TEXT } from "@/lib/audio-job-rules";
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

/** Makes `versionId` the track's current one. RLS hides other studios' tracks; the composite FK refuses another track's version. */
async function setCurrent(supabase: Supabase, trackId: string, versionId: string): Promise<VersionResult> {
  const { data, error } = await supabase.from("tracks").update({ current_version_id: versionId }).eq("id", trackId).select("id");
  // No row: not this user's track (RLS hides it or refuses the update). 23503: not this track's version.
  // 42501: no update privilege at all. All look the same, so nothing leaks about other studios' tracks.
  if ((!error && data.length === 0) || error?.code === "23503" || error?.code === "42501") {
    return { ok: false, error: "You can't change this track's current version." };
  }
  if (error) {
    console.error("setCurrent:", error.code, error.message);
    return { ok: false, error: "Couldn't change the current version. Try again." };
  }
  return { ok: true };
}

/** Make current from the player (#90): `{ trackId, versionId }`. */
export async function makeCurrent(input: unknown): Promise<VersionResult> {
  const { trackId, versionId } = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  if (typeof trackId !== "string" || !isUuid(trackId) || typeof versionId !== "string" || !isUuid(versionId)) return BAD;
  if (!(await getSessionUser())) return ENDED;
  const r = await setCurrent(await createClient(), trackId, versionId);
  if (r.ok) refresh();
  return r;
}

/**
 * Manage versions' Save: `{ trackId, names?: { versionId, name }[], versionIds?: string[], currentId?: string }`. Saves
 * the renames, then the whole order (top first), then the current version, and stops at the first refusal. What was
 * saved before it stays saved, and the message says so.
 */
export async function saveVersions(input: unknown): Promise<VersionResult> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return BAD;
  const { trackId, names = [], versionIds, currentId } = input as Record<string, unknown>;
  if (typeof trackId !== "string" || !isUuid(trackId)) return BAD;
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
    const { data, error } = await supabase.from("versions").update({ name }).eq("id", id).eq("track_id", trackId).select("id");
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
    const { error } = await supabase.rpc("reorder_versions", { track_id: trackId, version_ids: order.value });
    if (error && error.code !== "42501" && error.code !== "22023") console.error("saveVersions: order:", error.code, error.message);
    const r = reorderVersionsOutcome(error);
    if (!r.ok) return stop(r);
    saved = true;
  }

  if (typeof currentId === "string") {
    const r = await setCurrent(supabase, trackId, currentId);
    if (!r.ok) return stop(r);
    saved = true;
  }
  return stop({ ok: true });
}

/**
 * Delete one version (#138, ADR 0016): `{ versionId }`. delete_version locks the track, deletes the row (members only;
 * comments, the review log and a track's only version refuse it) and returns it. Database first, then R2, and only keys
 * inside the returned row's own track folder. If R2 fails, the version stays deleted and its audio waits for the sweep (#134).
 */
export async function deleteVersion(input: unknown): Promise<DeleteVersionResult> {
  const { versionId } = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  if (typeof versionId !== "string" || !isUuid(versionId)) return BAD;
  if (!(await getSessionUser())) return ENDED;

  const { data, error } = await (await createClient()).rpc("delete_version", { version_id: versionId });
  if (error && !["42501", "23503", "MX422", "MX423"].includes(error.code)) console.error("deleteVersion:", error.code, error.message);
  const row = !error && data && typeof data === "object" && !Array.isArray(data)
    ? (data as { workspace_id: string; track_id: string; object_key: string; playback_object_key?: string | null; preview_object_key?: string | null })
    : null;

  let r2: { ok: boolean } | null = null;
  if (row) {
    // An AIFF's playback copy (ADR 0021, #305) and the client preview (#455) go with it, only at the keys its original implies.
    const keys = deletableKeys(row);
    if (!keys) {
      console.error("deleteVersion: key outside its track folder, not deleted from storage:", row.object_key, row.playback_object_key, row.preview_object_key);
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

/**
 * "Try again" on a version whose client preview gave up (ADR 0026, #455): `retry_preview` starts its job again (members
 * only; it does nothing for a version that has a preview or a job still trying), then pokes the worker route after the
 * response, as an upload does.
 */
export async function retryPreview(input: unknown): Promise<VersionResult> {
  const { versionId } = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  if (typeof versionId !== "string" || !isUuid(versionId)) return BAD;
  if (!(await getSessionUser())) return ENDED;
  const { error } = await (await createClient()).rpc("retry_preview", { p_version_id: versionId });
  if (error?.code === "42501") return { ok: false, error: "Version not found." };
  if (error) {
    console.error("retryPreview:", error.code, error.message);
    return { ok: false, error: PREVIEW_TEXT.retryFailed };
  }
  after(() => pokeAudioWorker("retry"));
  refresh();
  return { ok: true };
}
