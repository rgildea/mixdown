// Comment rules (#46), shared by the composer and POST /api/comments.
import { expect, test } from "@playwright/test";
import { byTimeline, checkComment, formatTimecode, MAX_BODY, MAX_NAME, type CommentRow } from "../src/lib/comment-rules";
import { MAX_DURATION_MS } from "../src/lib/waveform-rules";

const SONG = "0b9a4c1e-2f3d-4e5a-8b6c-7d8e9f0a1b2c";
const VERSION = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const ok = { songId: SONG, versionId: VERSION, atMs: 83_000, body: "Vocal is buried here", authorName: "R.G." };

test("a valid comment comes back trimmed", () => {
  expect(checkComment({ ...ok, body: "  Vocal is buried here \n", authorName: " R.G. " })).toEqual(ok);
});

test("a whole-mix comment has no timestamp; 0 and the 24 h limit are valid times", () => {
  expect(checkComment({ ...ok, atMs: null })).toEqual({ ...ok, atMs: null });
  expect(checkComment({ ...ok, atMs: 0 })).toEqual({ ...ok, atMs: 0 });
  expect(checkComment({ ...ok, atMs: MAX_DURATION_MS })).toEqual({ ...ok, atMs: MAX_DURATION_MS });
});

test("timestamps must be whole milliseconds within the mix-length limit", () => {
  for (const atMs of [-1, 1.5, MAX_DURATION_MS + 1, NaN, "83000", undefined]) {
    expect(checkComment({ ...ok, atMs }), String(atMs)).toEqual({ error: "Invalid timestamp." });
  }
});

test("song and version ids must be UUIDs", () => {
  for (const bad of [{ songId: "1" }, { versionId: "" }, { songId: `${SONG}x` }, { versionId: 42 }, { songId: undefined }]) {
    expect(checkComment({ ...ok, ...bad }), JSON.stringify(bad)).toEqual({ error: "Invalid comment." });
  }
  expect(checkComment({ ...ok, songId: SONG.toUpperCase() })).not.toHaveProperty("error");
});

test("non-objects are refused", () => {
  for (const input of [null, undefined, "comment", 42]) expect(checkComment(input)).toEqual({ error: "Invalid comment." });
});

test("the body is required and limited, after trimming", () => {
  expect(checkComment({ ...ok, body: "   " })).toEqual({ error: "Write a comment first." });
  expect(checkComment({ ...ok, body: 42 })).toEqual({ error: "Write a comment first." });
  expect(checkComment({ ...ok, body: ` ${"a".repeat(MAX_BODY)} ` })).not.toHaveProperty("error");
  expect(checkComment({ ...ok, body: "a".repeat(MAX_BODY + 1) })).toEqual({
    error: "Keep comments under 2,000 characters.",
  });
});

test("the name is required and limited, after trimming", () => {
  expect(checkComment({ ...ok, authorName: " " })).toEqual({ error: "Add your name so the engineer knows who's commenting." });
  expect(checkComment({ ...ok, authorName: null })).toEqual({ error: "Add your name so the engineer knows who's commenting." });
  expect(checkComment({ ...ok, authorName: "a".repeat(MAX_NAME) })).not.toHaveProperty("error");
  expect(checkComment({ ...ok, authorName: "a".repeat(MAX_NAME + 1) })).toEqual({ error: "Keep your name under 80 characters." });
});

test("formatTimecode floors, so a comment shows the second it was made in", () => {
  expect(formatTimecode(0)).toBe("0:00");
  expect(formatTimecode(83_999)).toBe("1:23"); // not 1:24
  expect(formatTimecode(599_999)).toBe("9:59");
  expect(formatTimecode(3_599_999)).toBe("59:59");
  expect(formatTimecode(3_600_000)).toBe("1:00:00");
  expect(formatTimecode(3_729_000)).toBe("1:02:09");
});

const row = (id: string, at_ms: number | null, created_at: string): CommentRow => ({
  id,
  at_ms,
  body: "",
  author_name: "",
  author_is_studio: false,
  created_at,
});

test("byTimeline: whole-mix comments first, then by time, then oldest first", () => {
  const rows = [
    row("late", 90_000, "2026-11-20T10:00:00Z"),
    row("early-newer", 5_000, "2026-11-21T10:00:00Z"),
    row("whole-newer", null, "2026-11-21T09:00:00Z"),
    row("early-older", 5_000, "2026-11-20T10:00:00Z"),
    row("zero", 0, "2026-11-22T10:00:00Z"),
    row("whole-older", null, "2026-11-19T09:00:00Z"),
  ];
  expect(rows.sort(byTimeline).map((r) => r.id)).toEqual([
    "whole-older",
    "whole-newer",
    "zero",
    "early-older",
    "early-newer",
    "late",
  ]);
});
