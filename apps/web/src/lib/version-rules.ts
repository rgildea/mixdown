import { isUuid } from "./comment-rules";
import { UPLOAD_EXTS } from "./upload-rules";
// Version numbering and object keys for mixes (ADR 0003, #113). Shared by the upload Server Actions;
// pure so every edge case has a unit test.

/** A sanity cap, far above any real track, so a tampered key can't claim an absurd number. */
export const MAX_VERSION_NUMBER = 9999;

type TrackRef = { id: string; workspace_id: string };

/** `{workspace_id}/{track_id}/v{n}-`: the key prefix for version n of a track. The upload adds `{uuid}.{ext}`. */
export function versionKeyPrefix(track: TrackRef, n: number): string {
  return `${track.workspace_id}/${track.id}/v${n}-`;
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/**
 * The version number in a key this track could have been issued, or null for any other key: another track
 * or workspace, another extension, a malformed number (`v0`, `v01`, `v1.5`), or one over the cap.
 */
export function versionFromKey(key: unknown, track: TrackRef, ext: string): number | null {
  if (typeof key !== "string") return null;
  const prefix = `${track.workspace_id}/${track.id}/v`;
  if (!key.startsWith(prefix)) return null;
  const m = new RegExp(`^([1-9][0-9]{0,3})-${UUID}\\.${ext}$`).exec(key.slice(prefix.length));
  if (!m) return null;
  const n = Number(m[1]);
  return n <= MAX_VERSION_NUMBER ? n : null;
}

/**
 * The key of an AIFF version's FLAC playback copy (ADR 0021): the original's key with `.play.flac` for its extension,
 * `{workspace_id}/{track_id}/v{n}-{uuid}.play.flac`. Null for a key that isn't one this track could have been issued for
 * an AIFF.
 */
export function playbackKeyFor(key: unknown, track: TrackRef): string | null {
  if (typeof key !== "string") return null;
  const isAiff = versionFromKey(key, track, "aiff") !== null || versionFromKey(key, track, "aif") !== null;
  return isAiff ? key.replace(/\.aiff?$/, ".play.flac") : null;
}

/** A version's client preview (ADR 0025, ADR 0026, #455): AAC-LC in MP4, made by the audio worker. */
export const PREVIEW_TYPE = "audio/mp4";

/**
 * The key of a version's client preview (ADR 0025, #455): the original's key with `.preview.m4a` for its extension,
 * beside it in the track's folder. Null for a key this track couldn't have been issued. The database builds the same
 * key for the worker (`audio_claim_job`) and refuses any other (`versions_guard_preview`).
 */
export function previewKeyFor(key: unknown, track: TrackRef): string | null {
  if (typeof key !== "string") return null;
  const ext = UPLOAD_EXTS.find((e) => versionFromKey(key, track, e) !== null);
  if (!ext) return null;
  return `${key.slice(0, -ext.length - 1)}.preview.m4a`;
}

/** The object a version plays from (ADR 0021): an AIFF's FLAC copy, else the original upload. */
export function playbackObjectKey(v: { object_key: string; playback_object_key?: string | null }): string {
  return v.playback_object_key ?? v.object_key;
}

/**
 * The version a track opens on (#87): `?v=N` when it names one of the track's versions, else the track's
 * current version (#90). Only a plain `N` counts (`3`, not `03`, `3.0` or `v3`); a repeated `?v=` uses the
 * first. Null only when the track has no versions.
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
 * A track's current version (#90): the one `tracks.current_version_id` names, or the latest when it names none
 * of these versions (null: no upload yet, or a stale id). Null only when the track has no versions.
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
 * A track's versions in the picker's order (#142, #248): the highest position first, which is newest first until the
 * engineer reorders. Ties (never stored, but harmless) fall back to the higher version number. Returns a copy.
 */
export function pickerOrder<V extends { version_number: number; position: number }>(versions: readonly V[]): V[] {
  return versions.toSorted((a, b) => b.position - a.position || b.version_number - a.version_number);
}

/** The new order in Manage versions' Save (#248): `{ versionIds }`, the whole list top first, unique uuids, lowercased. */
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

/** The reorder_versions RPC's outcome as a message: 42501 (not a member), 22023 (a stale list), or anything else. */
export function reorderVersionsOutcome(error: { code?: string } | null): ReorderVersionsResult {
  if (!error) return { ok: true };
  if (error.code === "42501") return { ok: false, error: "You can't reorder this track's versions." };
  if (error.code === "22023") return { ok: false, error: VERSIONS_STALE };
  return { ok: false, error: "Couldn't save the new order. Try again." };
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

/** Why a typed name can't be saved, or null if it can (shared by the dialog and saveVersions). */
export function versionNameError(name: string): { ok: false; error: string } | null {
  const n = Array.from(name.trim()).length;
  if (n === 0) return { ok: false, error: "A version needs a name." };
  if (n > VERSION_NAME_MAX) return { ok: false, error: `Keep the name to ${VERSION_NAME_MAX} characters.` };
  return null;
}

/**
 * The player's details line (#405) and the version picker (#700): a version's file name shows only when it says something its name doesn't, that is,
 * when the name isn't the file name without its extension (what an upload names a version by default).
 */
export function showsFileName(filename: string | null | undefined, name: string, versionNumber: number): filename is string {
  return typeof filename === "string" && filename !== "" && versionNameFromFile(filename, versionNumber) !== name.trim();
}

/**
 * The versions in the picker that share their upload day with another (#700, S14): those show the time too, so two
 * uploads of one day can be told apart. `day` gives a timestamp's day in the viewer's time zone.
 */
export function sharedDayIds(versions: readonly { id: string; created_at: string }[], day: (iso: string) => string): Set<string> {
  const counts = new Map<string, number>();
  for (const v of versions) counts.set(day(v.created_at), (counts.get(day(v.created_at)) ?? 0) + 1);
  return new Set(versions.filter((v) => counts.get(day(v.created_at))! > 1).map((v) => v.id));
}

/** How many characters a cut file name keeps at its end (#405): the part that tells files apart, and the extension. */
export const FILE_NAME_TAIL = 15;

/**
 * A file name split for a middle cut (#405): the start, which the page cuts with an ellipsis when the line is too narrow,
 * and the last `tail` characters (code points), which always show. A name no longer than `tail` is all tail.
 */
export function splitFileName(filename: string, tail = FILE_NAME_TAIL): { start: string; end: string } {
  const chars = Array.from(filename);
  if (chars.length <= tail) return { start: "", end: filename };
  return { start: chars.slice(0, -tail).join(""), end: chars.slice(-tail).join("") };
}

/** The `<audio>`'s name for a version: "Play v2, Vocal up" (#432: the page renders it before the player names it). */
export function playLabel(v: { version_number: number; name: string }): string {
  return `Play v${v.version_number}, ${v.name}`;
}
