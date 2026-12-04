// Track delete (ADR 0016, #25): the rules shared by the confirm dialog, the deleteTrack and deleteTracks Server Actions and
// the Tracks page.

import { isUuid } from "./comment-rules";

/** Where a delete dialog leaves its outcome for the next page's alert (read once, then removed). */
export const DELETED_KEY = "mixdown.deleted";

/** The R2 folder holding every version of a track (ADR 0003 keys: `{workspace_id}/{track_id}/v{n}-{uuid}.{ext}`). */
export function trackPrefix(row: { workspace_id: string; id: string }): string {
  return `${row.workspace_id}/${row.id}/`;
}

/** The dialog's confirm field: the exact title, case-sensitive, ignoring spaces around what was typed. */
export function titleConfirmed(typed: string, title: string): boolean {
  return typed.trim() === title.trim() && title.trim() !== "";
}

/** What deleteTrack answers. `storageFailed`: the track is gone but some audio is left for the sweep (#134). */
export type DeleteTrackResult = { ok: true; title: string; storageFailed: boolean } | { ok: false; error: string };

export const NOT_ALLOWED = "You can't delete this track. It may already be deleted.";

/**
 * Maps the database delete and the R2 cleanup to the answer (database first, then R2). No row: not this user's
 * track, or already gone (RLS makes both look the same). A row with R2 failing is still a deleted track.
 */
export function deleteTrackOutcome(
  db: { row: { title: string } | null; error: boolean },
  r2: { ok: boolean } | null,
): DeleteTrackResult {
  if (db.error) return { ok: false, error: "Couldn't delete the track. Try again." };
  if (!db.row) return { ok: false, error: NOT_ALLOWED };
  return { ok: true, title: db.row.title, storageFailed: !r2?.ok };
}

/** The message after a delete (a track or a project). */
export function deletedMessage(title: string, storageFailed: boolean): string {
  return storageFailed
    ? `Deleted ${title}. Some of its audio files couldn't be removed from storage yet. Nobody can reach them, and they'll be cleaned up later.`
    : `Deleted ${title}.`;
}

/** "1 version", "4 versions". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * The most tracks one deleteTracks request removes (#351). The ids go in the database request's URL, so it stays short;
 * Cancel all sends more in several requests.
 */
export const MAX_TRACKS_PER_DELETE = 100;

/**
 * deleteTracks' `trackIds` (#351, Cancel all's new tracks in one request): 1 to MAX_TRACKS_PER_DELETE uuids, repeats
 * dropped. Null for anything else, so a bad request deletes nothing.
 */
export function parseTrackIds(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_TRACKS_PER_DELETE) return null;
  if (!v.every((id) => typeof id === "string" && isUuid(id))) return null;
  return [...new Set(v as string[])];
}
