// Track delete (ADR 0016, #25): the rules shared by the confirm dialog, the deleteTrack and deleteTracks Server Actions and
// the Tracks page.

import { isUuid } from "./comment-rules";

/** Where a delete dialog leaves its outcome for the next page's alert (read once, then removed). */
export const DELETED_KEY = "mixdown.deleted";

/** The dialog's confirm field: the exact title, case-sensitive, ignoring spaces around what was typed. */
export function titleConfirmed(typed: string, title: string): boolean {
  return typed.trim() === title.trim() && title.trim() !== "";
}

/** What deleteTrack answers. Its audio is deleted by the audio worker from the ledger rows the delete wrote (ADR 0027). */
export type DeleteTrackResult = { ok: true; title: string } | { ok: false; error: string };

export const NOT_ALLOWED = "You can't delete this track. It may already be deleted.";

/** Maps the database delete to the answer. No row: not this user's track, or already gone (RLS makes both look the same). */
export function deleteTrackOutcome(db: { row: { title: string } | null; error: boolean }): DeleteTrackResult {
  if (db.error) return { ok: false, error: "Couldn't delete the track. Try again." };
  if (!db.row) return { ok: false, error: NOT_ALLOWED };
  return { ok: true, title: db.row.title };
}

/** The message after a delete (a track or a project). */
export function deletedMessage(title: string): string {
  return `Deleted ${title}.`;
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
