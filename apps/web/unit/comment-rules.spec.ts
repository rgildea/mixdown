// Comment rules (#46), shared by the composer and POST /api/comments.
import { expect, test } from "@playwright/test";
import {
  byTimeline,
  checkBody,
  checkComment,
  checkCommentChange,
  commentActions,
  formatTimecode,
  isUuid,
  MAX_BODY,
  MAX_NAME,
  type CommentRow,
} from "../src/lib/comment-rules";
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
  author_user_id: null,
  created_at,
  edited_at: null,
  resolved_at: null,
  resolved_by_name: null,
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

// ---------- Edit, delete and resolve (ADR 0013; #121, #122, #115) ----------

test("checkBody trims, and keeps the posting limits (1 to 2000 characters)", () => {
  expect(checkBody("  new text \n")).toEqual({ body: "new text" });
  expect(checkBody("a".repeat(MAX_BODY))).toEqual({ body: "a".repeat(MAX_BODY) });
  expect(checkBody("a".repeat(MAX_BODY + 1))).toEqual({ error: "Keep comments under 2,000 characters." });
  for (const bad of ["", "   \n", null, undefined, 42]) {
    expect(checkBody(bad), String(bad)).toEqual({ error: "Write a comment first." });
  }
});

test("checkCommentChange: edit needs a valid body; resolve and reopen need nothing else", () => {
  expect(checkCommentChange({ action: "edit", body: " Fixed " })).toEqual({ action: "edit", body: "Fixed" });
  expect(checkCommentChange({ action: "edit", body: " " })).toEqual({ error: "Write a comment first." });
  expect(checkCommentChange({ action: "edit" })).toEqual({ error: "Write a comment first." });
  expect(checkCommentChange({ action: "resolve", body: "ignored" })).toEqual({ action: "resolve" });
  expect(checkCommentChange({ action: "reopen" })).toEqual({ action: "reopen" });
  for (const bad of [null, "edit", 1, [], {}, { action: "delete" }, { action: "RESOLVE" }]) {
    expect(checkCommentChange(bad), JSON.stringify(bad)).toEqual({ error: "Invalid request." });
  }
});

test("isUuid", () => {
  expect(isUuid(SONG)).toBe(true);
  expect(isUuid(SONG.toUpperCase())).toBe(true);
  for (const bad of ["", "1", `${SONG}x`, SONG.slice(1)]) expect(isUuid(bad), bad).toBe(false);
});

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const open = { author_user_id: ME, resolved_at: null };
const resolved = { author_user_id: ME, resolved_at: "2026-11-23T10:00:00Z" };

const CURRENT = true;
const NOT_CURRENT = false;
const client = { id: ME, moderator: false };
const studio = { id: ME, moderator: true };

test("commentActions: on the current version a client's own open comment offers Edit and Delete, not Resolve (#249)", () => {
  expect(commentActions(open, client, CURRENT)).toEqual({ edit: true, resolve: false, delete: true });
});

test("commentActions: on a version other than the current one a client may resolve their own comment", () => {
  expect(commentActions(open, client, NOT_CURRENT)).toEqual({ edit: true, resolve: true, delete: true });
});

test("commentActions: a client's own resolved comment can be reopened on any version", () => {
  expect(commentActions(resolved, client, CURRENT)).toEqual({ edit: false, resolve: true, delete: true });
  expect(commentActions(resolved, client, NOT_CURRENT)).toEqual({ edit: false, resolve: true, delete: true });
});

test("commentActions: a client gets nothing on someone else's comment, on any version, open or resolved", () => {
  for (const onCurrent of [CURRENT, NOT_CURRENT]) {
    for (const c of [open, resolved]) {
      expect(commentActions({ ...c, author_user_id: OTHER }, client, onCurrent)).toEqual({ edit: false, resolve: false, delete: false });
      expect(commentActions({ ...c, author_user_id: null }, client, onCurrent)).toEqual({ edit: false, resolve: false, delete: false });
    }
  }
});

test("commentActions: with comments off a client's own comments are read only, open or resolved, on any version (#230)", () => {
  for (const onCurrent of [CURRENT, NOT_CURRENT]) {
    for (const c of [open, resolved]) {
      expect(commentActions(c, { ...client, closed: true }, onCurrent)).toEqual({ edit: false, resolve: false, delete: false });
    }
  }
});

test("commentActions: comments off changes nothing for the studio (#230)", () => {
  for (const onCurrent of [CURRENT, NOT_CURRENT]) {
    expect(commentActions(open, { ...studio, closed: true }, onCurrent)).toEqual(commentActions(open, studio, onCurrent));
    const other = { ...open, author_user_id: OTHER };
    expect(commentActions(other, { ...studio, closed: true }, onCurrent)).toEqual(commentActions(other, studio, onCurrent));
  }
});

test("commentActions: the studio resolves and deletes any comment on any version, its own included (#249)", () => {
  for (const onCurrent of [CURRENT, NOT_CURRENT]) {
    expect(commentActions(open, studio, onCurrent)).toEqual({ edit: true, resolve: true, delete: true });
    expect(commentActions({ ...open, author_user_id: OTHER }, studio, onCurrent)).toEqual({ edit: false, resolve: true, delete: true });
    expect(commentActions({ ...open, author_user_id: null }, studio, onCurrent)).toEqual({ edit: false, resolve: true, delete: true });
    expect(commentActions(resolved, studio, onCurrent)).toEqual({ edit: false, resolve: true, delete: true });
    expect(commentActions({ ...resolved, author_user_id: OTHER }, studio, onCurrent)).toEqual({ edit: false, resolve: true, delete: true });
  }
});

test("commentActions: no session (null id) never matches an orphaned comment's null author", () => {
  for (const onCurrent of [CURRENT, NOT_CURRENT]) {
    expect(commentActions({ ...open, author_user_id: null }, { id: null, moderator: false }, onCurrent)).toEqual({
      edit: false,
      resolve: false,
      delete: false,
    });
  }
});
