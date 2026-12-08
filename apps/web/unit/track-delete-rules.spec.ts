// Track delete rules (ADR 0016, #25).
import { expect, test } from "@playwright/test";
import {
  deletedMessage,
  deleteTrackOutcome,
  MAX_TRACKS_PER_DELETE,
  NOT_ALLOWED,
  parseTrackIds,
  plural,
  titleConfirmed,
} from "../src/lib/track-delete-rules";

const TRACK = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";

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

test("deleteTrackOutcome: deleted (its audio goes through the ledger, ADR 0027)", () => {
  expect(deleteTrackOutcome({ row: { title: "T" }, error: false })).toEqual({ ok: true, title: "T" });
});

test("deleteTrackOutcome: no row (not yours, or already gone) is refused", () => {
  expect(deleteTrackOutcome({ row: null, error: false })).toEqual({ ok: false, error: NOT_ALLOWED });
});

test("deleteTrackOutcome: a database error never says deleted", () => {
  expect(deleteTrackOutcome({ row: null, error: true })).toEqual({ ok: false, error: "Couldn't delete the track. Try again." });
  expect(deleteTrackOutcome({ row: { title: "T" }, error: true }).ok).toBe(false);
});

test("deletedMessage", () => {
  expect(deletedMessage("Slow dissolve")).toBe("Deleted Slow dissolve.");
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
