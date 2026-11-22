// Version numbers and object keys (ADR 0003, #113). E2E (versions.spec.ts, "finishUpload refuses a key that
// skips ahead…"; server-checks.spec.ts for foreign keys) proves finishUpload enforces them; these cover the edge cases.
import { expect, test } from "@playwright/test";
import {
  currentVersion,
  newestFirst,
  latestVersion,
  MAX_VERSION_NUMBER,
  nextVersionNumber,
  pickVersion,
  versionFromKey,
  versionKeyPrefix,
} from "../src/lib/version-rules";

const song = { id: "5a000000-0000-0000-0000-00000000000a", workspace_id: "a0000000-0000-0000-0000-000000000001" };
const uuid = "0f8fad5b-d9cb-469f-a165-70867728950e";
const key = (n: string | number, ext = "wav", s = song) => `${s.workspace_id}/${s.id}/v${n}-${uuid}.${ext}`;

test("the next version is one more than the highest, or 1 for a song with none", () => {
  expect(nextVersionNumber(null)).toBe(1);
  expect(nextVersionNumber(undefined)).toBe(1);
  expect(nextVersionNumber(1)).toBe(2);
  expect(nextVersionNumber(41)).toBe(42);
  for (const bad of [0, -3, 1.5, Number.NaN]) expect(nextVersionNumber(bad), String(bad)).toBe(1);
});

test("the key prefix carries the workspace, the song and the real version number", () => {
  expect(versionKeyPrefix(song, 3)).toBe(`${song.workspace_id}/${song.id}/v3-`);
  expect(versionFromKey(versionKeyPrefix(song, 3) + `${uuid}.mp3`, song, "mp3")).toBe(3);
});

test("a key this song could have been issued gives its version number", () => {
  expect(versionFromKey(key(1), song, "wav")).toBe(1);
  expect(versionFromKey(key(12), song, "wav")).toBe(12);
  expect(versionFromKey(key(MAX_VERSION_NUMBER), song, "wav")).toBe(MAX_VERSION_NUMBER);
});

test("any other key is refused", () => {
  const other = { id: "5b000000-0000-0000-0000-00000000000b", workspace_id: song.workspace_id };
  const otherWs = { id: song.id, workspace_id: "b0000000-0000-0000-0000-000000000002" };
  for (const k of [
    key(1, "wav", other), // another song
    key(1, "wav", otherWs), // another workspace
    key(1, "mp3"), // another extension than the file's
    key(0), key("01"), key("1.5"), key(-1), key(""), key("x"), key(10000), // malformed or over the cap
    `${key(1)}.wav`, `../${key(1)}`, key(1).replace(uuid, "not-a-uuid"), key(1).toUpperCase(),
    `${song.workspace_id}/${song.id}/v1-${uuid}.wav\n`,
  ]) {
    expect(versionFromKey(k, song, "wav"), k).toBeNull();
  }
  for (const bad of [null, undefined, 1, {}, [key(1)]]) expect(versionFromKey(bad, song, "wav")).toBeNull();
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

test("a song with no versions opens none", () => {
  expect(pickVersion([], "1", null)).toBeNull();
  expect(pickVersion([], undefined, null)).toBeNull();
  expect(latestVersion([])).toBeNull();
});

test("the latest is the highest number, whatever the order; the picker lists newest first", () => {
  expect(latestVersion([v(1)])).toEqual(v(1));
  expect(latestVersion([v(10), v(9), v(2)])).toEqual(v(10)); // numbers, not strings
  expect(newestFirst([v(10), v(9), v(2)]).map((x) => x.version_number)).toEqual([10, 9, 2]);
  expect(newestFirst([v(1), v(2), v(10)]).map((x) => x.version_number)).toEqual([10, 2, 1]); // oldest first in
  expect(newestFirst([v(3), v(2)])).toEqual([v(3), v(2)]); // already newest first
  expect(newestFirst([v(4)])).toEqual([v(4)]);
  expect(newestFirst([])).toEqual([]);
  const input = [v(2), v(1)];
  newestFirst(input);
  expect(input).toEqual([v(2), v(1)]); // unchanged
});

// The current version (#90). E2E (versions.spec.ts) proves the pages and song list use it.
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
