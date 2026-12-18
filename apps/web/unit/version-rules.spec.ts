// Version numbers and object keys (ADR 0003, #113). E2E (versions.spec.ts, "finishUpload refuses a key that
// skips ahead…"; server-checks.spec.ts for foreign keys) proves finishUpload enforces them; these cover the edge cases.
import { expect, test } from "@playwright/test";
import {
  playLabel,
  currentVersion,
  parseVersionName,
  parseVersionOrder,
  versionNameError,
  versionNameFromFile,
  showsFileName,
  sharedDayIds,
  splitFileName,
  FILE_NAME_TAIL,
  pickerOrder,
  reorderVersionsOutcome,
  VERSIONS_STALE,
  latestVersion,
  MAX_VERSION_NUMBER,
  pickVersion,
  playbackKeyFor,
  playbackObjectKey,
  previewKeyFor,
  versionFromKey,
  versionKeyPrefix,
} from "../src/lib/version-rules";

const track = { id: "5a000000-0000-0000-0000-00000000000a", workspace_id: "a0000000-0000-0000-0000-000000000001" };
const uuid = "0f8fad5b-d9cb-469f-a165-70867728950e";
const key = (n: string | number, ext = "wav", s = track) => `${s.workspace_id}/${s.id}/v${n}-${uuid}.${ext}`;

test("the key prefix carries the workspace, the track and the real version number", () => {
  expect(versionKeyPrefix(track, 3)).toBe(`${track.workspace_id}/${track.id}/v3-`);
  expect(versionFromKey(versionKeyPrefix(track, 3) + `${uuid}.mp3`, track, "mp3")).toBe(3);
});

test("a version's client preview sits beside it as .preview.m4a (#455, ADR 0025)", () => {
  const stem = `${track.workspace_id}/${track.id}/v3-${uuid}`;
  for (const ext of ["wav", "aiff", "aif", "flac", "mp3", "aac", "m4a"]) expect(previewKeyFor(key(3, ext), track), ext).toBe(`${stem}.preview.m4a`);
  // Only for keys this track could have been issued.
  const other = { ...track, id: "5a000000-0000-0000-0000-00000000000b" };
  expect(previewKeyFor(key(3, "wav", other), track)).toBeNull();
  for (const ext of ["play.flac", "preview.m4a", "ogg", "WAV"]) expect(previewKeyFor(key(3, ext), track), ext).toBeNull();
  expect(previewKeyFor(key(0), track)).toBeNull();
  expect(previewKeyFor(undefined, track)).toBeNull();
});

test("an AIFF version's playback copy sits beside it as .play.flac (#305, ADR 0021)", () => {
  expect(playbackKeyFor(key(3, "aiff"), track)).toBe(`${track.workspace_id}/${track.id}/v3-${uuid}.play.flac`);
  expect(playbackKeyFor(key(12, "aif"), track)).toBe(`${track.workspace_id}/${track.id}/v12-${uuid}.play.flac`);
  // Only AIFF versions have one, and only for this track's keys.
  for (const ext of ["wav", "flac", "mp3", "aac", "m4a", "play.flac"]) expect(playbackKeyFor(key(3, ext), track), ext).toBeNull();
  const other = { ...track, id: "5a000000-0000-0000-0000-00000000000b" };
  expect(playbackKeyFor(key(3, "aiff", other), track)).toBeNull();
  expect(playbackKeyFor(key(3, "AIFF"), track)).toBeNull(); // keys are issued lower case
  expect(playbackKeyFor(null, track)).toBeNull();
  expect(versionFromKey(`${track.workspace_id}/${track.id}/v3-${uuid}.play.flac`, track, "flac")).toBeNull();
});

test("a version plays its playback copy when it has one, else its original (ADR 0021)", () => {
  expect(playbackObjectKey({ object_key: "a.aiff", playback_object_key: "a.play.flac" })).toBe("a.play.flac");
  expect(playbackObjectKey({ object_key: "a.wav", playback_object_key: null })).toBe("a.wav");
  expect(playbackObjectKey({ object_key: "a.wav" })).toBe("a.wav");
});

test("a key this track could have been issued gives its version number", () => {
  expect(versionFromKey(key(1), track, "wav")).toBe(1);
  expect(versionFromKey(key(12), track, "wav")).toBe(12);
  expect(versionFromKey(key(MAX_VERSION_NUMBER), track, "wav")).toBe(MAX_VERSION_NUMBER);
});

test("any other key is refused", () => {
  const other = { id: "5b000000-0000-0000-0000-00000000000b", workspace_id: track.workspace_id };
  const otherWs = { id: track.id, workspace_id: "b0000000-0000-0000-0000-000000000002" };
  for (const k of [
    key(1, "wav", other), // another track
    key(1, "wav", otherWs), // another workspace
    key(1, "mp3"), // another extension than the file's
    key(0), key("01"), key("1.5"), key(-1), key(""), key("x"), key(10000), // malformed or over the cap
    `${key(1)}.wav`, `../${key(1)}`, key(1).replace(uuid, "not-a-uuid"), key(1).toUpperCase(),
    `${track.workspace_id}/${track.id}/v1-${uuid}.wav\n`,
  ]) {
    expect(versionFromKey(k, track, "wav"), k).toBeNull();
  }
  for (const bad of [null, undefined, 1, {}, [key(1)]]) expect(versionFromKey(bad, track, "wav")).toBeNull();
});

// The version a page opens on (#87). E2E (versions.spec.ts) proves the pages use it.
const v = (n: number) => ({ id: `id-${n}`, version_number: n });
const three = [v(2), v(1), v(3)]; // not in order, as the database may return them

test("?v=N opens version N", () => {
  expect(pickVersion(three, "1", null)).toEqual(v(1));
  expect(pickVersion(three, "2", null)).toEqual(v(2));
  expect(pickVersion(three, "3", null)).toEqual(v(3));
});

test("no ?v, or one that names no version, opens the latest when no version is current", () => {
  expect(pickVersion(three, undefined, null)).toEqual(v(3));
  for (const bad of ["", "4", "0", "-1", "03", "3.0", "1e0", " 2", "2 ", "v2", "abc", "99999", "0x2"]) {
    expect(pickVersion(three, bad, null), JSON.stringify(bad)).toEqual(v(3));
  }
});

test("a repeated ?v uses the first", () => {
  expect(pickVersion(three, ["1", "2"], null)).toEqual(v(1));
  expect(pickVersion(three, ["9", "1"], null)).toEqual(v(3));
  expect(pickVersion(three, [], null)).toEqual(v(3));
});

test("a track with no versions opens none", () => {
  expect(pickVersion([], "1", null)).toBeNull();
  expect(pickVersion([], undefined, null)).toBeNull();
  expect(latestVersion([])).toBeNull();
});

test("the latest is the highest number, whatever the order", () => {
  expect(latestVersion([v(1)])).toEqual(v(1));
  expect(latestVersion([v(10), v(9), v(2)])).toEqual(v(10)); // numbers, not strings
});

// The picker's order (#248): highest position first; positions start as the version numbers, so newest first.
const p = (n: number, position = n) => ({ id: `id-${n}`, version_number: n, position });
test("the picker lists the highest position first, newest first until someone reorders", () => {
  const nums = (vs: { version_number: number }[]) => vs.map((x) => x.version_number);
  expect(nums(pickerOrder([p(10), p(9), p(2)]))).toEqual([10, 9, 2]); // numbers, not strings
  expect(nums(pickerOrder([p(1), p(2), p(10)]))).toEqual([10, 2, 1]); // oldest first in
  expect(nums(pickerOrder([p(1, 3), p(2, 1), p(3, 2)]))).toEqual([1, 3, 2]); // reordered: v1 on top
  expect(nums(pickerOrder([p(1, 2), p(2, 2), p(3, 1)]))).toEqual([2, 1, 3]); // a tie: the higher number first
  expect(pickerOrder([p(4)])).toEqual([p(4)]);
  expect(pickerOrder([])).toEqual([]);
  const input = [p(1), p(2)];
  pickerOrder(input);
  expect(input).toEqual([p(1), p(2)]); // unchanged
  // "Latest" stays the highest number, wherever it sits.
  expect(latestVersion([p(1, 3), p(3, 1), p(2, 2)])).toEqual(p(3, 1));
});

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
test("parseVersionOrder takes the whole list as unique uuids, lowercased", () => {
  expect(parseVersionOrder({ versionIds: [U1, U2] })).toEqual({ ok: true, value: [U1, U2] });
  expect(parseVersionOrder({ versionIds: [U1.toUpperCase()] })).toEqual({ ok: true, value: [U1] });
  expect(parseVersionOrder({ versionIds: [U1, U1.toUpperCase()] }).ok).toBe(false); // a duplicate, any case
  expect(parseVersionOrder({ versionIds: [] }).ok).toBe(false); // a track always has a version
  expect(parseVersionOrder({ versionIds: [U1, "nope"] }).ok).toBe(false);
  expect(parseVersionOrder({ versionIds: [U1, 7] }).ok).toBe(false);
  expect(parseVersionOrder({ versionIds: U1 }).ok).toBe(false);
  expect(parseVersionOrder({ versionIds: Array.from({ length: 501 }, () => U1) }).ok).toBe(false);
  expect(parseVersionOrder({}).ok).toBe(false);
  expect(parseVersionOrder([U1]).ok).toBe(false);
  expect(parseVersionOrder(null).ok).toBe(false);
  expect(parseVersionOrder("x").ok).toBe(false);
});

test("reorderVersionsOutcome maps the database's answer to a message", () => {
  expect(reorderVersionsOutcome(null)).toEqual({ ok: true });
  expect(reorderVersionsOutcome({ code: "42501" })).toEqual({ ok: false, error: "You can't reorder this track's versions." });
  expect(reorderVersionsOutcome({ code: "22023" })).toEqual({ ok: false, error: VERSIONS_STALE });
  expect(reorderVersionsOutcome({ code: "XX000" })).toEqual({ ok: false, error: "Couldn't save the new order. Try again." });
  expect(reorderVersionsOutcome({})).toEqual({ ok: false, error: "Couldn't save the new order. Try again." });
});

// The current version (#90). E2E (versions.spec.ts) proves the pages and track list use it.
test("the current version is the one the pointer names, whatever its number", () => {
  expect(currentVersion(three, "id-1")).toEqual(v(1));
  expect(currentVersion(three, "id-3")).toEqual(v(3));
});

test("a pointer that names none of the versions falls back to the latest", () => {
  for (const id of [null, undefined, "", "id-4", "ID-1"]) expect(currentVersion(three, id), String(id)).toEqual(v(3));
  expect(currentVersion([], "id-1")).toBeNull();
  expect(currentVersion([], null)).toBeNull();
});

test("no ?v, or one that names no version, opens the current version", () => {
  expect(pickVersion(three, undefined, "id-1")).toEqual(v(1));
  for (const bad of ["", "4", "03", "v2"]) expect(pickVersion(three, bad, "id-2"), bad).toEqual(v(2));
});

test("?v=N wins over the current version", () => {
  expect(pickVersion(three, "3", "id-1")).toEqual(v(3));
  expect(pickVersion(three, ["1", "2"], "id-2")).toEqual(v(1));
});

// Version names (#131). pgTAP (version_names.test.sql) proves the database's backfill and insert rule agree.
test("versionNameFromFile strips the last extension, trims, cuts to 200, and falls back to v{n}", () => {
  expect(versionNameFromFile("Song A mix 3.wav", 1)).toBe("Song A mix 3");
  expect(versionNameFromFile("OVERPASS alt DRY (final).v2.wav", 2)).toBe("OVERPASS alt DRY (final).v2"); // several dots
  expect(versionNameFromFile("no extension", 4)).toBe("no extension");
  expect(versionNameFromFile(".wav", 3)).toBe("v3"); // only an extension
  expect(versionNameFromFile("   .wav", 3)).toBe("v3");
  // The same whitespace as the database's rule (JavaScript's trim() set): Unicode spaces at the ends go, inside stay.
  expect(versionNameFromFile("\u00a0Night\u3000drive\u00a0\t.wav", 7)).toBe("Night\u3000drive");
  expect(versionNameFromFile("\ufeff\u2003.wav", 8)).toBe("v8");
  expect(versionNameFromFile("  spaced name  .mp3", 1)).toBe("spaced name"); // whitespace
  expect(versionNameFromFile("trailing dot.", 1)).toBe("trailing dot");
  expect(versionNameFromFile("", 7)).toBe("v7");
  expect(versionNameFromFile(`${"x".repeat(250)}.wav`, 1)).toBe("x".repeat(200)); // the 255-character file name limit
  expect(versionNameFromFile(`${"x".repeat(199)} y.wav`, 1)).toBe("x".repeat(199)); // cut, then trimmed
  expect(Array.from(versionNameFromFile(`${"🎛".repeat(201)}.wav`, 1))).toHaveLength(200); // characters, not UTF-16 units
});

test("a rename's name is 1 to 200 characters after trimming", () => {
  expect(parseVersionName({ name: "  Vocal up 1 dB " })).toEqual({ ok: true, value: "Vocal up 1 dB" });
  expect(parseVersionName({ name: "x".repeat(200) })).toEqual({ ok: true, value: "x".repeat(200) });
  expect(parseVersionName({ name: "🎛".repeat(200) }).ok).toBe(true);
  expect(parseVersionName({ name: "x".repeat(201) })).toEqual({ ok: false, error: "Keep the name to 200 characters." });
  expect(parseVersionName({ name: "   " })).toEqual({ ok: false, error: "A version needs a name." });
  expect(parseVersionName({ name: "" }).ok).toBe(false);
  expect(parseVersionName({ name: 7 }).ok).toBe(false);
  expect(parseVersionName({}).ok).toBe(false);
  expect(parseVersionName(null).ok).toBe(false);
  expect(parseVersionName(["x"]).ok).toBe(false);
  expect(versionNameError("ok")).toBeNull();
});

test("showsFileName: only when the version's name isn't its file name without the extension (#405)", () => {
  expect(showsFileName("low_tide_mix3.wav", "low_tide_mix3", 3)).toBe(false); // the default name
  expect(showsFileName("low_tide_mix3.wav", "Final, vocal up", 3)).toBe(true); // renamed
  expect(showsFileName("low_tide_mix3.wav", "low_tide_mix3.wav", 3)).toBe(true); // named with its extension
  expect(showsFileName(".wav", "v2", 2)).toBe(false); // nothing but an extension: named v{n}
  expect(showsFileName(" spaced .mp3", "spaced", 1)).toBe(false); // trimmed like an upload's name
  expect(showsFileName(undefined, "Night Drive", 1)).toBe(false); // the client's page has no file names
  expect(showsFileName(null, "Night Drive", 1)).toBe(false);
  expect(showsFileName("", "Night Drive", 1)).toBe(false);
});

test("splitFileName keeps the last characters whole, so the extension and the part that differs never cut (#405)", () => {
  expect(splitFileName("glasshouse_mix1_final_vocal_up_master.mp3")).toEqual({
    start: "glasshouse_mix1_final_voca",
    end: "l_up_master.mp3",
  });
  expect(splitFileName("glasshouse_mix1_final_vocal_up_master.mp3").end).toHaveLength(FILE_NAME_TAIL);
  expect(splitFileName("short.wav")).toEqual({ start: "", end: "short.wav" });
  expect(splitFileName("x".repeat(FILE_NAME_TAIL))).toEqual({ start: "", end: "x".repeat(FILE_NAME_TAIL) });
  expect(splitFileName("abcdef.wav", 4)).toEqual({ start: "abcdef", end: ".wav" });
  // Characters, not UTF-16 units: an emoji is never split in two.
  expect(splitFileName("🎛🎛🎛.wav", 5)).toEqual({ start: "🎛🎛", end: "🎛.wav" });
  expect(splitFileName("")).toEqual({ start: "", end: "" });
});

test("playLabel names a version's audio element", () => {
  expect(playLabel({ version_number: 2, name: "Vocal up" })).toBe("Play v2, Vocal up");
});

test("sharedDayIds: the versions whose day another version shares, by the viewer's day (#700)", () => {
  const day = (iso: string) => iso.slice(0, 10);
  const v = (id: string, created_at: string) => ({ id, created_at });
  expect(sharedDayIds([], day)).toEqual(new Set());
  expect(sharedDayIds([v("a", "2026-12-01T10:00:00Z")], day)).toEqual(new Set());
  expect(
    sharedDayIds(
      [v("a", "2026-12-01T10:00:00Z"), v("b", "2026-12-02T10:00:00Z"), v("c", "2026-12-01T23:00:00Z"), v("d", "2026-12-01T09:00:00Z")],
      day,
    ),
  ).toEqual(new Set(["a", "c", "d"]));
  // The day is the caller's: in a time zone where 23:00 UTC is the next day, c no longer shares a's.
  const shifted = (iso: string) => new Date(Date.parse(iso) + 2 * 3600_000).toISOString().slice(0, 10);
  expect(sharedDayIds([v("a", "2026-12-01T10:00:00Z"), v("c", "2026-12-01T23:00:00Z")], shifted)).toEqual(new Set());
});
