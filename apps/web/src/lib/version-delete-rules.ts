// Delete one version (#138, ADR 0016): the rules shared by the Manage versions dialog and the deleteVersion Server Action.
// The database enforces every refusal; these only explain them and map its answers.

import { DELIVERED_DELETE, DELIVERED_DELETE_MESSAGE } from "./delivery-rules";
import { playbackKeyFor, previewKeyFor, versionFromKey } from "./version-rules";
import { UPLOAD_EXTS } from "./upload-rules";

export type DeletableVersion = { id: string; version_number: number; comments: number; reviewed: boolean };

/** Why a version can't be deleted, shown beside its disabled trash icon; null when it can. */
export function deleteBlocker(v: Pick<DeletableVersion, "comments" | "reviewed">, versionCount: number): string | null {
  if (v.comments > 0) return `Has ${v.comments} ${v.comments === 1 ? "comment" : "comments"}`;
  if (v.reviewed) return "In a review";
  if (versionCount <= 1) return "Only version";
  return null;
}

/**
 * The version that is current after deleting `deletedId`: the current one if it stays, else the latest remaining
 * (what the database's trigger picks). Null when nothing would remain.
 */
export function currentAfterDelete<V extends { id: string; version_number: number }>(
  versions: readonly V[],
  deletedId: string,
  currentId: string | null,
): V | null {
  const rest = versions.filter((v) => v.id !== deletedId);
  const stays = rest.find((v) => v.id === currentId);
  if (stays) return stays;
  return rest.reduce<V | null>((best, v) => (best === null || v.version_number > best.version_number ? v : best), null);
}

/**
 * Whether a deleted row's object key sits in that row's own track folder, as an upload of this track would have been
 * named (`{workspace_id}/{track_id}/v{n}-{uuid}.{ext}`, any extension `upload-rules.ts` accepts). The database doesn't constrain keys of rows inserted through
 * the API, so the action checks before deleting anything from storage.
 */
export function keyInTrackFolder(key: unknown, row: { workspace_id: string; track_id: string }): boolean {
  const track = { id: row.track_id, workspace_id: row.workspace_id };
  return UPLOAD_EXTS.some((ext) => versionFromKey(key, track, ext) !== null);
}

/**
 * The storage keys to delete for a deleted row: its object, an AIFF's playback copy (ADR 0021, #305) and its client
 * preview (ADR 0025, #455), each only when its key is exactly the one its original implies. Null when any key isn't one this
 * track's upload could have had: then nothing is deleted and the audio waits for the sweep (#134).
 */
export function deletableKeys(row: {
  workspace_id: string;
  track_id: string;
  object_key: unknown;
  playback_object_key?: unknown;
  preview_object_key?: unknown;
}): string[] | null {
  if (!keyInTrackFolder(row.object_key, row)) return null;
  const key = row.object_key as string;
  const track = { id: row.track_id, workspace_id: row.workspace_id };
  const keys = [key];
  if (row.playback_object_key != null) {
    const copy = playbackKeyFor(key, track);
    if (copy === null || row.playback_object_key !== copy) return null;
    keys.push(copy);
  }
  // The client preview's key is always deleted, saved or not: a worker run may have stored it and died, or still be
  // writing it (it then deletes its own object when it finds the version gone). A DELETE of a missing key is a no-op.
  const preview = previewKeyFor(key, track);
  if (row.preview_object_key != null && row.preview_object_key !== preview) return null;
  if (preview !== null) keys.push(preview);
  return keys;
}

/** What deleteVersion answers. `storageFailed`: the version is gone but its audio waits for the sweep (#134). */
export type DeleteVersionResult = { ok: true; storageFailed: boolean } | { ok: false; error: string };

export const VERSION_NOT_ALLOWED = "You can't delete this version. It may already be deleted.";

/** The database's answer (an error code and message, or the deleted row) and the R2 delete, mapped to a message. */
export function deleteVersionOutcome(
  db: { error: { code?: string; message?: string } | null; row: { object_key: string } | null },
  r2: { ok: boolean } | null,
): DeleteVersionResult {
  const e = db.error;
  if (e) {
    if (e.code === "42501") return { ok: false, error: VERSION_NOT_ALLOWED };
    if (e.code === DELIVERED_DELETE) return { ok: false, error: DELIVERED_DELETE_MESSAGE };
    if (e.code === "MX422") {
      return { ok: false, error: "This is the track's only version. Delete the track instead." };
    }
    if (e.code === "23503") {
      return {
        ok: false,
        error: /comments/.test(e.message ?? "")
          ? "Someone commented on this version, so it can't be deleted. Delete the track instead."
          : "This version is in a review, so it can't be deleted. Delete the track instead.",
      };
    }
    return { ok: false, error: "Couldn't delete the version. Try again." };
  }
  if (!db.row) return { ok: false, error: VERSION_NOT_ALLOWED };
  return { ok: true, storageFailed: !r2?.ok };
}
