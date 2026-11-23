// Song delete rules (ADR 0016, #25).
import { expect, test } from "@playwright/test";
import { deletedMessage, deleteSongOutcome, NOT_ALLOWED, plural, songPrefix, titleConfirmed } from "../src/lib/song-delete-rules";

const WS = "0b9a4c1e-2f3d-4e5a-8b6c-7d8e9f0a1b2c";
const SONG = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";

test("songPrefix is the song's own folder, from the row's workspace and id", () => {
  expect(songPrefix({ workspace_id: WS, id: SONG })).toBe(`${WS}/${SONG}/`);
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

test("deleteSongOutcome: deleted and R2 cleaned", () => {
  expect(deleteSongOutcome({ row: { title: "T" }, error: false }, { ok: true })).toEqual({
    status: 200,
    body: { ok: true, title: "T", storageFailed: false },
  });
});

test("deleteSongOutcome: deleted but R2 failed is still a deleted song, with storageFailed", () => {
  expect(deleteSongOutcome({ row: { title: "T" }, error: false }, { ok: false })).toEqual({
    status: 200,
    body: { ok: true, title: "T", storageFailed: true },
  });
  // R2 never tried (shouldn't happen with a row) counts as not cleaned, never as cleaned.
  expect(deleteSongOutcome({ row: { title: "T" }, error: false }, null).body).toEqual({ ok: true, title: "T", storageFailed: true });
});

test("deleteSongOutcome: no row (not yours, or already gone) is refused, whatever R2 says", () => {
  expect(deleteSongOutcome({ row: null, error: false }, null)).toEqual({ status: 403, body: { ok: false, error: NOT_ALLOWED } });
  expect(deleteSongOutcome({ row: null, error: false }, { ok: true }).status).toBe(403);
});

test("deleteSongOutcome: a database error is a 500 and never says deleted", () => {
  expect(deleteSongOutcome({ row: null, error: true }, null)).toEqual({
    status: 500,
    body: { ok: false, error: "Couldn't delete the song. Try again." },
  });
  expect(deleteSongOutcome({ row: { title: "T" }, error: true }, { ok: true }).status).toBe(500);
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
