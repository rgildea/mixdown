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

/**
 * The version a song page opens on (#87): `?v=N` when it names one of the song's versions, else the song's
 * current version (#90). Only a plain `N` counts (`3`, not `03`, `3.0` or `v3`); a repeated `?v=` uses the
 * first. Null only when the song has no versions.
 */
export function pickVersion<V extends { id: string; version_number: number }>(
  versions: readonly V[],
  param: string | string[] | undefined,
  currentId: string | null | undefined,
): V | null {
  const raw = Array.isArray(param) ? param[0] : param;
  if (typeof raw === "string" && /^[1-9][0-9]{0,3}$/.test(raw)) {
    const n = Number(raw);
    const match = versions.find((v) => v.version_number === n);
    if (match) return match;
  }
  return currentVersion(versions, currentId);
}

/**
 * A song's current version (#90): the one `songs.current_version_id` names, or the latest when it names none
 * of these versions (null: no upload yet, or a stale id). Null only when the song has no versions.
 */
export function currentVersion<V extends { id: string; version_number: number }>(
  versions: readonly V[],
  currentId: string | null | undefined,
): V | null {
  return versions.find((v) => v.id === currentId) ?? latestVersion(versions);
}

/** The highest-numbered version, or null for none. */
export function latestVersion<V extends { version_number: number }>(versions: readonly V[]): V | null {
  return versions.reduce<V | null>((best, v) => (best === null || v.version_number > best.version_number ? v : best), null);
}

/** A song's versions newest first, for the version picker (#142). Returns a copy; the input is unchanged. */
export function newestFirst<V extends { version_number: number }>(versions: readonly V[]): V[] {
  return versions.toSorted((a, b) => b.version_number - a.version_number);
}
