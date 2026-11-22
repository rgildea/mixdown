// Version numbers and object keys (ADR 0003, #113). E2E (versions.spec.ts, "finishUpload refuses a key that
// skips ahead…"; server-checks.spec.ts for foreign keys) proves finishUpload enforces them; these cover the edge cases.
import { expect, test } from "@playwright/test";
import {
  byVersionNumber,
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
  expect(pickVersion(three, "1")).toEqual(v(1));
  expect(pickVersion(three, "2")).toEqual(v(2));
  expect(pickVersion(three, "3")).toEqual(v(3));
});

test("no ?v, or one that names no version, opens the latest", () => {
  expect(pickVersion(three, undefined)).toEqual(v(3));
  for (const bad of ["", "4", "0", "-1", "03", "3.0", "1e0", " 2", "2 ", "v2", "abc", "99999", "0x2"]) {
    expect(pickVersion(three, bad), JSON.stringify(bad)).toEqual(v(3));
  }
});

test("a repeated ?v uses the first", () => {
  expect(pickVersion(three, ["1", "2"])).toEqual(v(1));
  expect(pickVersion(three, ["9", "1"])).toEqual(v(3));
  expect(pickVersion(three, [])).toEqual(v(3));
});

test("a song with no versions opens none", () => {
  expect(pickVersion([], "1")).toBeNull();
  expect(pickVersion([], undefined)).toBeNull();
  expect(latestVersion([])).toBeNull();
});

test("the latest is the highest number, whatever the order; the picker lists oldest first", () => {
  expect(latestVersion([v(1)])).toEqual(v(1));
  expect(latestVersion([v(10), v(9), v(2)])).toEqual(v(10)); // numbers, not strings
  expect(byVersionNumber([v(10), v(9), v(2)]).map((x) => x.version_number)).toEqual([2, 9, 10]);
  const input = [v(2), v(1)];
  byVersionNumber(input);
  expect(input).toEqual([v(2), v(1)]); // unchanged
});
