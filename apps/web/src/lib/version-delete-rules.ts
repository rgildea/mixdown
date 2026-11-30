// Delete one version (#138, ADR 0016): the rules shared by the Manage versions dialog and DELETE /api/mixes/:id.
// The database enforces every refusal; these only explain them and map its answers.

import { playbackKeyFor, versionFromKey } from "./version-rules";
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
 * Whether a deleted row's object key sits in that row's own song folder, as an upload of this song would have been
 * named (`{workspace_id}/{song_id}/v{n}-{uuid}.{ext}`, any extension `upload-rules.ts` accepts). The database doesn't constrain keys of rows inserted through
 * the API, so the route checks before deleting anything from storage.
 */
export function keyInSongFolder(key: unknown, row: { workspace_id: string; song_id: string }): boolean {
  const song = { id: row.song_id, workspace_id: row.workspace_id };
  return UPLOAD_EXTS.some((ext) => versionFromKey(key, song, ext) !== null);
}

/**
 * The storage keys to delete for a deleted row: its object, and an AIFF's playback copy (ADR 0021, #305) when the copy's
 * key is exactly the one its original implies. Null when any key isn't one this song's upload could have had: then
 * nothing is deleted and the audio waits for the sweep (#134).
 */
export function deletableKeys(row: {
  workspace_id: string;
  song_id: string;
  object_key: unknown;
  playback_object_key?: unknown;
}): string[] | null {
  if (!keyInSongFolder(row.object_key, row)) return null;
  const key = row.object_key as string;
  if (row.playback_object_key == null) return [key];
  const copy = playbackKeyFor(key, { id: row.song_id, workspace_id: row.workspace_id });
  return copy !== null && row.playback_object_key === copy ? [key, copy] : null;
}

/** What DELETE /api/mixes/:id answers. `storageFailed`: the version is gone but its audio waits for the sweep (#134). */
export type DeleteVersionResult = { ok: true; storageFailed: boolean } | { ok: false; error: string };

export const VERSION_NOT_ALLOWED = "You can't delete this version. It may already be deleted.";

/** The database's answer (an error code and message, or the deleted row) and the R2 delete, mapped to the response. */
export function deleteVersionOutcome(
  db: { error: { code?: string; message?: string } | null; row: { object_key: string } | null },
  r2: { ok: boolean } | null,
): { status: number; body: DeleteVersionResult } {
  const e = db.error;
  if (e) {
    if (e.code === "42501") return { status: 403, body: { ok: false, error: VERSION_NOT_ALLOWED } };
    if (e.code === "MX422") {
      return { status: 409, body: { ok: false, error: "This is the track's only version. Delete the track instead." } };
    }
    if (e.code === "23503") {
      return {
        status: 409,
        body: {
          ok: false,
          error: /comments/.test(e.message ?? "")
            ? "Someone commented on this version, so it can't be deleted. Delete the track instead."
            : "This version is in a review, so it can't be deleted. Delete the track instead.",
        },
      };
    }
    return { status: 500, body: { ok: false, error: "Couldn't delete the version. Try again." } };
  }
  if (!db.row) return { status: 403, body: { ok: false, error: VERSION_NOT_ALLOWED } };
  return { status: 200, body: { ok: true, storageFailed: !r2?.ok } };
}
