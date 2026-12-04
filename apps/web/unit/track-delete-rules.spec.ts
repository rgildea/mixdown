// Track delete rules (ADR 0016, #25).
import { expect, test } from "@playwright/test";
import {
  deletedMessage,
  deleteTrackOutcome,
  MAX_TRACKS_PER_DELETE,
  NOT_ALLOWED,
  parseTrackIds,
  plural,
  trackPrefix,
  titleConfirmed,
} from "../src/lib/track-delete-rules";

const WS = "0b9a4c1e-2f3d-4e5a-8b6c-7d8e9f0a1b2c";
const TRACK = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";

test("trackPrefix is the track's own folder, from the row's workspace and id", () => {
  expect(trackPrefix({ workspace_id: WS, id: TRACK })).toBe(`${WS}/${TRACK}/`);
});

test("titleConfirmed: exact and case-sensitive, ignoring spaces around what was typed", () => {
  expect(titleConfirmed("Slow dissolve", "Slow dissolve")).toBe(true);
  expect(titleConfirmed("  Slow dissolve \n", "Slow dissolve")).toBe(true);
  expect(titleConfirmed("slow dissolve", "Slow dissolve")).toBe(false);
  expect(titleConfirmed("Slow diss", "Slow dissolve")).toBe(false);
  expect(titleConfirmed("Slow  dissolve", "Slow dissolve")).toBe(false); // inner spaces count
  expect(titleConfirmed("", "Slow dissolve")).toBe(false);
  expect(titleConfirmed("", "")).toBe(false); // never enabled by an empty match
  expect(titleConfirmed("   ", "  ")).toBe(false);
});

test("deleteTrackOutcome: deleted and R2 cleaned", () => {
  expect(deleteTrackOutcome({ row: { title: "T" }, error: false }, { ok: true })).toEqual({ ok: true, title: "T", storageFailed: false });
});

test("deleteTrackOutcome: deleted but R2 failed is still a deleted track, with storageFailed", () => {
  expect(deleteTrackOutcome({ row: { title: "T" }, error: false }, { ok: false })).toEqual({ ok: true, title: "T", storageFailed: true });
  // R2 never tried (shouldn't happen with a row) counts as not cleaned, never as cleaned.
  expect(deleteTrackOutcome({ row: { title: "T" }, error: false }, null)).toEqual({ ok: true, title: "T", storageFailed: true });
});

test("deleteTrackOutcome: no row (not yours, or already gone) is refused, whatever R2 says", () => {
  expect(deleteTrackOutcome({ row: null, error: false }, null)).toEqual({ ok: false, error: NOT_ALLOWED });
  expect(deleteTrackOutcome({ row: null, error: false }, { ok: true }).ok).toBe(false);
});

test("deleteTrackOutcome: a database error never says deleted", () => {
  expect(deleteTrackOutcome({ row: null, error: true }, null)).toEqual({ ok: false, error: "Couldn't delete the track. Try again." });
  expect(deleteTrackOutcome({ row: { title: "T" }, error: true }, { ok: true }).ok).toBe(false);
});

test("deletedMessage", () => {
  expect(deletedMessage("Slow dissolve", false)).toBe("Deleted Slow dissolve.");
  expect(deletedMessage("Slow dissolve", true)).toBe(
    "Deleted Slow dissolve. Some of its audio files couldn't be removed from storage yet. Nobody can reach them, and they'll be cleaned up later.",
  );
});

test("plural", () => {
  expect(plural(0, "version")).toBe("0 versions");
  expect(plural(1, "version")).toBe("1 version");
  expect(plural(12, "comment")).toBe("12 comments");
  expect(plural(1, "active share link", "active share links")).toBe("1 active share link");
  expect(plural(2, "active share link", "active share links")).toBe("2 active share links");
});

test("parseTrackIds: 1 or more uuids, repeats dropped, in order", () => {
  const other = "2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a";
  expect(parseTrackIds([TRACK])).toEqual([TRACK]);
  expect(parseTrackIds([TRACK, other, TRACK])).toEqual([TRACK, other]);
  expect(parseTrackIds(Array.from({ length: MAX_TRACKS_PER_DELETE }, () => TRACK))).toEqual([TRACK]);
});

test("parseTrackIds: anything else is refused whole, so a bad request deletes nothing", () => {
  expect(parseTrackIds([])).toBeNull();
  expect(parseTrackIds(Array.from({ length: MAX_TRACKS_PER_DELETE + 1 }, () => TRACK))).toBeNull();
  expect(parseTrackIds([TRACK, "not-a-uuid"])).toBeNull();
  expect(parseTrackIds([TRACK, 7])).toBeNull();
  expect(parseTrackIds([TRACK, null])).toBeNull();
  expect(parseTrackIds(TRACK)).toBeNull(); // one id, not a list
  expect(parseTrackIds(undefined)).toBeNull();
  expect(parseTrackIds({ 0: TRACK, length: 1 })).toBeNull();
});
