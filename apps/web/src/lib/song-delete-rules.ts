// Song delete (ADR 0016, #25): the rules shared by the confirm dialog, DELETE /api/songs/:id and the Songs page.

/** Where a delete dialog leaves its outcome for the next page's alert (read once, then removed). */
export const DELETED_KEY = "mixdown.deleted";

/** The R2 folder holding every version of a song (ADR 0003 keys: `{workspace_id}/{song_id}/v{n}-{uuid}.{ext}`). */
export function songPrefix(row: { workspace_id: string; id: string }): string {
  return `${row.workspace_id}/${row.id}/`;
}

/** The dialog's confirm field: the exact title, case-sensitive, ignoring spaces around what was typed. */
export function titleConfirmed(typed: string, title: string): boolean {
  return typed.trim() === title.trim() && title.trim() !== "";
}

/** What DELETE /api/songs/:id answers. `storageFailed`: the song is gone but some audio is left for the sweep (#134). */
export type DeleteSongResult = { ok: true; title: string; storageFailed: boolean } | { ok: false; error: string };

export const NOT_ALLOWED = "You can't delete this song. It may already be deleted.";

/**
 * Maps the database delete and the R2 cleanup to the response (database first, then R2). No row: not this user's
 * song, or already gone (RLS makes both look the same). A row with R2 failing is still a deleted song.
 */
export function deleteSongOutcome(
  db: { row: { title: string } | null; error: boolean },
  r2: { ok: boolean } | null,
): { status: number; body: DeleteSongResult } {
  if (db.error) return { status: 500, body: { ok: false, error: "Couldn't delete the song. Try again." } };
  if (!db.row) return { status: 403, body: { ok: false, error: NOT_ALLOWED } };
  return { status: 200, body: { ok: true, title: db.row.title, storageFailed: !r2?.ok } };
}

/** The message after a delete (a song or a project). */
export function deletedMessage(title: string, storageFailed: boolean): string {
  return storageFailed
    ? `Deleted ${title}. Some of its audio files couldn't be removed from storage yet. Nobody can reach them, and they'll be cleaned up later.`
    : `Deleted ${title}.`;
}

/** "1 version", "4 versions". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
