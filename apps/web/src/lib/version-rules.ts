import { isUuid } from "./comment-rules";
// Version numbering and object keys for mixes (ADR 0003, #113). Shared by the upload Server Actions;
// pure so every edge case has a unit test.

/** A sanity cap, far above any real song, so a tampered key can't claim an absurd number. */
export const MAX_VERSION_NUMBER = 9999;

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
 * The key of an AIFF version's FLAC playback copy (ADR 0021): the original's key with `.play.flac` for its extension,
 * `{workspace_id}/{song_id}/v{n}-{uuid}.play.flac`. Null for a key that isn't one this song could have been issued for
 * an AIFF.
 */
export function playbackKeyFor(key: unknown, song: SongRef): string | null {
  if (typeof key !== "string") return null;
  const isAiff = versionFromKey(key, song, "aiff") !== null || versionFromKey(key, song, "aif") !== null;
  return isAiff ? key.replace(/\.aiff?$/, ".play.flac") : null;
}

/** The object a version plays from (ADR 0021): an AIFF's FLAC copy, else the original upload. */
export function playbackObjectKey(v: { object_key: string; playback_object_key?: string | null }): string {
  return v.playback_object_key ?? v.object_key;
}

/**
 * The version a track opens on (#87): `?v=N` when it names one of the song's versions, else the song's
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

/**
 * A song's versions in the picker's order (#142, #248): the highest position first, which is newest first until the
 * engineer reorders. Ties (never stored, but harmless) fall back to the higher version number. Returns a copy.
 */
export function pickerOrder<V extends { version_number: number; position: number }>(versions: readonly V[]): V[] {
  return versions.toSorted((a, b) => b.position - a.position || b.version_number - a.version_number);
}

/** `PUT /api/songs/:id/order`'s body (#248): `{ versionIds }`, the whole list top first, unique uuids, lowercased. */
export function parseVersionOrder(input: unknown): { ok: true; value: string[] } | { ok: false; error: string } {
  const bad = { ok: false as const, error: "Invalid request." };
  if (typeof input !== "object" || input === null || Array.isArray(input)) return bad;
  const { versionIds } = input as Record<string, unknown>;
  if (!Array.isArray(versionIds) || versionIds.length === 0 || versionIds.length > 500) return bad;
  if (!versionIds.every((id): id is string => typeof id === "string" && isUuid(id))) return bad;
  const lower = versionIds.map((id) => id.toLowerCase());
  if (new Set(lower).size !== lower.length) return bad;
  return { ok: true, value: lower };
}

export type ReorderVersionsResult = { ok: true } | { ok: false; error: string };
export const VERSIONS_STALE = "The version list changed. Reload and try again.";

/** The reorder_versions RPC's outcome as the route's status and body: 42501 → 403, 22023 (stale list) → 409. */
export function reorderVersionsOutcome(error: { code?: string } | null): { status: number; body: ReorderVersionsResult } {
  if (!error) return { status: 200, body: { ok: true } };
  if (error.code === "42501") return { status: 403, body: { ok: false, error: "You can't reorder this track's versions." } };
  if (error.code === "22023") return { status: 409, body: { ok: false, error: VERSIONS_STALE } };
  return { status: 500, body: { ok: false, error: "Couldn't save the new order. Try again." } };
}

// ---------- Version names (#131, ADR 0016) ----------
export const VERSION_NAME_MAX = 200;

/** The characters of `s` (code points, as Postgres counts them), cut to `max` and trimmed. */
const cut = (s: string, max: number) => Array.from(s).slice(0, max).join("").trim();

/**
 * A new version's name from its file name: the last extension stripped, trimmed, cut to 200 characters, and `v{n}`
 * if nothing is left. The migration's backfill and insert trigger apply the same rule, and its CHECK trims with the
 * same whitespace as `trim()` (listed there); keep them in step.
 */
export function versionNameFromFile(filename: string, versionNumber: number): string {
  return cut(filename.replace(/\.[^.]*$/, "").trim(), VERSION_NAME_MAX) || `v${versionNumber}`;
}

/** A rename's name (#131): trimmed, 1 to 200 characters. The database checks the same. */
export function parseVersionName(input: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { ok: false, error: "Invalid request." };
  const { name } = input as Record<string, unknown>;
  if (typeof name !== "string") return { ok: false, error: "Invalid request." };
  return versionNameError(name) ?? { ok: true, value: name.trim() };
}

/** Why a typed name can't be saved, or null if it can (shared by the dialog and the route). */
export function versionNameError(name: string): { ok: false; error: string } | null {
  const n = Array.from(name.trim()).length;
  if (n === 0) return { ok: false, error: "A version needs a name." };
  if (n > VERSION_NAME_MAX) return { ok: false, error: `Keep the name to ${VERSION_NAME_MAX} characters.` };
  return null;
}
