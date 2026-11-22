// Version numbering and object keys for mixes (ADR 0003, #113). Shared by the upload Server Actions;
// pure so every edge case has a unit test.

/** A sanity cap, far above any real song, so a tampered key can't claim an absurd number. */
export const MAX_VERSION_NUMBER = 9999;

/** The number the next upload of a song gets: one more than its highest version, or 1 for none. */
export function nextVersionNumber(highest: number | null | undefined): number {
  return typeof highest === "number" && Number.isSafeInteger(highest) && highest > 0 ? highest + 1 : 1;
}

type SongRef = { id: string; workspace_id: string };

/** `{workspace_id}/{song_id}/v{n}-`: the key prefix for version n of a song. The upload adds `{uuid}.{ext}`. */
export function versionKeyPrefix(song: SongRef, n: number): string {
  return `${song.workspace_id}/${song.id}/v${n}-`;
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/**
 * The version number in a key this song could have been issued, or null for any other key: another song
 * or workspace, another extension, a malformed number (`v0`, `v01`, `v1.5`), or one over the cap.
 */
export function versionFromKey(key: unknown, song: SongRef, ext: string): number | null {
  if (typeof key !== "string") return null;
  const prefix = `${song.workspace_id}/${song.id}/v`;
  if (!key.startsWith(prefix)) return null;
  const m = new RegExp(`^([1-9][0-9]{0,3})-${UUID}\\.${ext}$`).exec(key.slice(prefix.length));
  if (!m) return null;
  const n = Number(m[1]);
  return n <= MAX_VERSION_NUMBER ? n : null;
}
