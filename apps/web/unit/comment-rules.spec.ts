// Comment rules (#46), shared by the composer and the comment Server Actions (app/comment-actions.ts).
import { expect, test } from "@playwright/test";
import {
  byTimeline,
  checkBody,
  reviewerName,
  canEndAt,
  checkComment,
  clampToDuration,
  formatCommentTime,
  MIN_RANGE_MS,
  postedNotice,
  postedLine,
  postedTimes,
  rangeFromDrag,
  checkCommentChange,
  commentActions,
  commentGroups,
  commentViewCounts,
  showsCommentViews,
  elsewhereNote,
  formatTimecode,
  openComments,
  isNewReply,
  isUuid,
  openThreadCount,
  threadCount,
  pinLabel,
  repliesByParent,
  MAX_BODY,
  MAX_NAME,
  type CommentRow,
} from "../src/lib/comment-rules";
import { MAX_DURATION_MS } from "../src/lib/waveform-rules";

const TRACK = "0b9a4c1e-2f3d-4e5a-8b6c-7d8e9f0a1b2c";
const VERSION = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const ok = { trackId: TRACK, versionId: VERSION, atMs: 83_000, endMs: null, parentId: null, body: "Vocal is buried here", authorName: "R.G." };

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

// ---------- Range comments (#139, ADR 0013) ----------

test("a range is a start and an end at least 1 s later; no end is a point, as before #139", () => {
  expect(checkComment({ ...ok, endMs: 84_000 })).toEqual({ ...ok, endMs: 84_000 });
  expect(checkComment({ ...ok, endMs: MAX_DURATION_MS })).toEqual({ ...ok, endMs: MAX_DURATION_MS });
  const noEnd: Record<string, unknown> = { ...ok };
  delete noEnd.endMs;
  expect(checkComment(noEnd)).toEqual(ok);
});

test("bad ranges are refused: too short, zero-length, backwards, no start, past 24 h, not whole ms", () => {
  for (const endMs of [83_999, 83_000, 82_000, MAX_DURATION_MS + 1, 84_000.5, NaN, "84000"]) {
    expect(checkComment({ ...ok, endMs }), String(endMs)).toEqual({ error: "Invalid range." });
  }
  expect(checkComment({ ...ok, atMs: null, endMs: 84_000 })).toEqual({ error: "Invalid range." });
});

test("clampToDuration: every posted time stays inside the stored duration, whole ms, never below 0", () => {
  expect(clampToDuration(59_999, 60_000)).toBe(59_999);
  expect(clampToDuration(60_000, 60_000)).toBe(60_000);
  expect(clampToDuration(60_001, 60_000)).toBe(60_000);
  expect(clampToDuration(1234.9, 60_000)).toBe(1234);
  expect(clampToDuration(-5, 60_000)).toBe(0);
  expect(clampToDuration(90_000_000, null)).toBe(90_000_000);
});

test("postedTimes: a point and a whole-mix comment", () => {
  expect(postedTimes(null, null, 60_000)).toEqual({ atMs: null, endMs: null });
  expect(postedTimes(null, 5_000, 60_000)).toEqual({ atMs: null, endMs: null });
  expect(postedTimes(42_000, null, 60_000)).toEqual({ atMs: 42_000, endMs: null });
  // The last frame: <audio> can run a few ms past the stored duration.
  expect(postedTimes(60_013, null, 60_000)).toEqual({ atMs: 60_000, endMs: null });
  expect(postedTimes(60_013, null, null)).toEqual({ atMs: 60_013, endMs: null });
});

test("postedTimes: clamp first, then the 1 s minimum", () => {
  expect(postedTimes(42_000, 58_000, 60_000)).toEqual({ atMs: 42_000, endMs: 58_000 });
  expect(postedTimes(42_000, 42_000 + MIN_RANGE_MS, 60_000)).toEqual({ atMs: 42_000, endMs: 43_000 });
  expect(postedTimes(42_000, 42_999, 60_000)).toEqual({ atMs: 42_000, endMs: null });
  expect(postedTimes(42_000, 42_000, 60_000)).toEqual({ atMs: 42_000, endMs: null });
  expect(postedTimes(50_000, 70_000, 60_000)).toEqual({ atMs: 50_000, endMs: 60_000 });
  // Over the last second, ending past the duration: 0.98 s once clamped, so a point.
  expect(postedTimes(59_020, 60_500, 60_000)).toEqual({ atMs: 59_020, endMs: null });
  expect(postedTimes(59_000, 60_500, 60_000)).toEqual({ atMs: 59_000, endMs: 60_000 });
  expect(postedTimes(42_000, 100_000, null)).toEqual({ atMs: 42_000, endMs: 100_000 });
});

test("rangeFromDrag: either way, the earlier time is the start; under 1 s is a point at the start", () => {
  expect(rangeFromDrag(42_000, 58_000, 60_000)).toEqual({ atMs: 42_000, endMs: 58_000 });
  expect(rangeFromDrag(58_000, 42_000, 60_000)).toEqual({ atMs: 42_000, endMs: 58_000 });
  expect(rangeFromDrag(42_500, 42_000, 60_000)).toEqual({ atMs: 42_000, endMs: null });
  expect(rangeFromDrag(59_500, 61_000, 60_000)).toEqual({ atMs: 59_500, endMs: null });
  expect(rangeFromDrag(-200, 3_000, 60_000)).toEqual({ atMs: 0, endMs: 3_000 });
});

test("canEndAt: a start, a stored duration and the playhead at least 1 s past the start", () => {
  expect(canEndAt(42_000, 58_000, 60_000)).toBe(true);
  expect(canEndAt(42_000, 43_000, 60_000)).toBe(true);
  expect(canEndAt(42_000, 42_999, 60_000)).toBe(false);
  expect(canEndAt(42_000, 30_000, 60_000)).toBe(false);
  expect(canEndAt(null, 58_000, 60_000)).toBe(false);
  expect(canEndAt(42_000, 58_000, null)).toBe(false);
  // Clamped to the end of the mix: still a range if that leaves 1 s.
  expect(canEndAt(58_000, 60_400, 60_000)).toBe(true);
  expect(canEndAt(59_500, 60_400, 60_000)).toBe(false);
});

test("formatCommentTime: 0:42–0:58 for a range, 0:42 for a point", () => {
  expect(formatCommentTime(42_000, 58_000)).toBe("0:42–0:58");
  expect(formatCommentTime(42_000, null)).toBe("0:42");
  expect(formatCommentTime(3_599_000, 3_661_000)).toBe("59:59–1:01:01");
});

test("postedNotice names where the comment went: a point, a range, or the whole mix (#688)", () => {
  expect(postedNotice(12_000, null)).toBe("Comment posted at 0:12");
  expect(postedNotice(12_000, 20_000)).toBe("Comment posted at 0:12 to 0:20");
  expect(postedNotice(null, null)).toBe("Comment posted on the whole mix");
});

test("track and version ids must be UUIDs", () => {
  for (const bad of [{ trackId: "1" }, { versionId: "" }, { trackId: `${TRACK}x` }, { versionId: 42 }, { trackId: undefined }]) {
    expect(checkComment({ ...ok, ...bad }), JSON.stringify(bad)).toEqual({ error: "Invalid comment." });
  }
  expect(checkComment({ ...ok, trackId: TRACK.toUpperCase() })).not.toHaveProperty("error");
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
  parent_id: null,
  deleted_at: null,
  at_ms,
  end_ms: null,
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
  expect(isUuid(TRACK)).toBe(true);
  expect(isUuid(TRACK.toUpperCase())).toBe(true);
  for (const bad of ["", "1", `${TRACK}x`, TRACK.slice(1)]) expect(isUuid(bad), bad).toBe(false);
});

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const open = { author_user_id: ME, resolved_at: null, parent_id: null, deleted_at: null };
const resolved = { author_user_id: ME, resolved_at: "2026-11-23T10:00:00Z", parent_id: null, deleted_at: null };

const CURRENT = true;
const NOT_CURRENT = false;
const client = { id: ME, moderator: false };
const studio = { id: ME, moderator: true };

test("commentActions: on the current version a client's own open comment offers Edit and Delete, not Resolve (#249)", () => {
  expect(commentActions(open, client, CURRENT)).toEqual({ reply: true, edit: true, resolve: false, delete: true });
});

test("commentActions: on a version other than the current one a client may resolve their own comment", () => {
  expect(commentActions(open, client, NOT_CURRENT)).toEqual({ reply: true, edit: true, resolve: true, delete: true });
});

test("commentActions: a client's own resolved comment can be reopened on any version", () => {
  expect(commentActions(resolved, client, CURRENT)).toEqual({ reply: true, edit: false, resolve: true, delete: true });
  expect(commentActions(resolved, client, NOT_CURRENT)).toEqual({ reply: true, edit: false, resolve: true, delete: true });
});

test("commentActions: a client gets nothing on someone else's comment, on any version, open or resolved", () => {
  for (const onCurrent of [CURRENT, NOT_CURRENT]) {
    for (const c of [open, resolved]) {
      expect(commentActions({ ...c, author_user_id: OTHER }, client, onCurrent)).toEqual({ reply: true, edit: false, resolve: false, delete: false });
      expect(commentActions({ ...c, author_user_id: null }, client, onCurrent)).toEqual({ reply: true, edit: false, resolve: false, delete: false });
    }
  }
});

test("commentActions: with comments off a client's own comments are read only, open or resolved, on any version (#230)", () => {
  for (const onCurrent of [CURRENT, NOT_CURRENT]) {
    for (const c of [open, resolved]) {
      expect(commentActions(c, { ...client, closed: true }, onCurrent)).toEqual({ reply: false, edit: false, resolve: false, delete: false });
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
    expect(commentActions(open, studio, onCurrent)).toEqual({ reply: true, edit: true, resolve: true, delete: true });
    expect(commentActions({ ...open, author_user_id: OTHER }, studio, onCurrent)).toEqual({ reply: true, edit: false, resolve: true, delete: true });
    expect(commentActions({ ...open, author_user_id: null }, studio, onCurrent)).toEqual({ reply: true, edit: false, resolve: true, delete: true });
    expect(commentActions(resolved, studio, onCurrent)).toEqual({ reply: true, edit: false, resolve: true, delete: true });
    expect(commentActions({ ...resolved, author_user_id: OTHER }, studio, onCurrent)).toEqual({ reply: true, edit: false, resolve: true, delete: true });
  }
});

test("commentActions: no session (null id) never matches an orphaned comment's null author", () => {
  for (const onCurrent of [CURRENT, NOT_CURRENT]) {
    expect(commentActions({ ...open, author_user_id: null }, { id: null, moderator: false }, onCurrent)).toEqual({
      reply: true,
      edit: false,
      resolve: false,
      delete: false,
    });
  }
});

// #102: This version / All versions / Open.
const vrow = (id: string, at_ms: number | null, resolved = false): CommentRow => ({
  id,
  parent_id: null,
  deleted_at: null,
  at_ms,
  end_ms: null,
  body: id,
  author_name: "J.M.",
  author_is_studio: false,
  author_user_id: null,
  created_at: `2026-12-01T10:00:0${id.length % 10}Z`,
  edited_at: null,
  resolved_at: resolved ? "2026-12-01T11:00:00Z" : null,
  resolved_by_name: resolved ? "R.G." : null,
});
const v1 = { id: "v1", version_number: 1, position: 1 };
const v2 = { id: "v2", version_number: 2, position: 2 };
const v3 = { id: "v3", version_number: 3, position: 3 };
const VERSIONS = [v1, v3, v2];
const BY_VERSION = {
  v3: [vrow("c3b", 130_000, true), vrow("c3a", 42_000)],
  v2: [vrow("c2c", 210_000, true), vrow("c2a", 40_000, true), vrow("c2b", 115_000)],
  v1: [vrow("c1b", 168_000), vrow("c1a", 12_000, true)],
};
const ids = (cs: { id: string }[]) => cs.map((c) => c.id);

test("the view switch shows once the views can differ: a second version or a resolved comment (#700)", () => {
  expect(showsCommentViews({}, [v1])).toBe(false); // no comments at all
  expect(showsCommentViews({ v1: [vrow("a", 1), vrow("b", 2)] }, [v1])).toBe(false); // one version, all open
  expect(showsCommentViews({ v1: [vrow("a", 1), vrow("b", 2, true)] }, [v1])).toBe(true); // a resolved one
  expect(showsCommentViews({ v1: [vrow("a", 1)] }, [v1, v2])).toBe(true); // a second version
  expect(showsCommentViews({}, [v1, v2])).toBe(false); // two versions, no comments
  // A resolved comment on a version no longer listed doesn't count.
  expect(showsCommentViews({ v1: [vrow("a", 1)], gone: [vrow("x", 1, true)] }, [v1])).toBe(false);
});

test("view counts: every comment on the player's version, every comment, the open ones (mockup 102-a)", () => {
  expect(commentViewCounts(BY_VERSION, VERSIONS, "v3")).toEqual({ version: 2, all: 7, open: 3 });
  expect(commentViewCounts(BY_VERSION, VERSIONS, "v1")).toEqual({ version: 2, all: 7, open: 3 });
  expect(commentViewCounts({}, VERSIONS, "v3")).toEqual({ version: 0, all: 0, open: 0 });
  // A version that has no comments yet, and comments on a version no longer listed, count nothing.
  expect(commentViewCounts({ ...BY_VERSION, gone: [vrow("x", 1)] }, [v3, { id: "v4", version_number: 4, position: 4 }], "v4")).toEqual({
    version: 0,
    all: 2,
    open: 1,
  });
});

test("All versions: groups newest first, each in timeline order; empty versions left out", () => {
  const groups = commentGroups({ ...BY_VERSION, v2: [] }, VERSIONS, true);
  expect(groups.map((g) => g.version.id)).toEqual(["v3", "v1"]);
  expect(groups.map((g) => ids(g.comments))).toEqual([["c3a", "c3b"], ["c1a", "c1b"]]);
});

test("All versions follows the picker's order when the engineer reordered (#248)", () => {
  const reordered = [{ ...v1, position: 9 }, v2, v3];
  expect(commentGroups(BY_VERSION, reordered, true).map((g) => g.version.id)).toEqual(["v1", "v3", "v2"]);
  // Same position (never stored): the higher number first.
  expect(commentGroups(BY_VERSION, [{ ...v1, position: 5 }, { ...v2, position: 5 }], true).map((g) => g.version.id)).toEqual(["v2", "v1"]);
});

test("All versions with Show resolved off: resolved comments go, and so does a group left empty", () => {
  const groups = commentGroups({ ...BY_VERSION, v1: [vrow("c1a", 12_000, true)] }, VERSIONS, false);
  expect(groups.map((g) => [g.version.id, ids(g.comments)])).toEqual([
    ["v3", ["c3a"]],
    ["v2", ["c2b"]],
  ]);
});

test("All versions leaves out comments on a version that's not listed (deleted meanwhile)", () => {
  expect(commentGroups(BY_VERSION, [v2], true).map((g) => g.version.id)).toEqual(["v2"]);
});

test("Open: every unresolved comment, newest version first then by time, each with its version", () => {
  expect(openComments(BY_VERSION, VERSIONS).map((r) => [r.version.id, r.comment.id])).toEqual([
    ["v3", "c3a"],
    ["v2", "c2b"],
    ["v1", "c1b"],
  ]);
  expect(openComments({ v1: [vrow("a", 1, true)] }, VERSIONS)).toEqual([]);
  // A whole-mix comment comes first in its version, as in the timeline.
  expect(ids(openComments({ v2: [vrow("t", 5), vrow("w", null)] }, VERSIONS).map((r) => r.comment))).toEqual(["w", "t"]);
});

test("Open keeps a comment just resolved there (for Undo) in its place", () => {
  expect(openComments(BY_VERSION, VERSIONS, new Set(["c2a"])).map((r) => r.comment.id)).toEqual(["c3a", "c2a", "c2b", "c1b"]);
});

test("This version empty: a link to the comments on other versions, if any (mockup 102-empty)", () => {
  const v4 = { id: "v4", version_number: 4, position: 4 };
  expect(elsewhereNote(BY_VERSION, [...VERSIONS, v4], "v4")).toBe("See 7 on earlier versions");
  expect(elsewhereNote({ v1: [vrow("a", 1)] }, [...VERSIONS, v4], "v4")).toBe("See 1 on an earlier version");
  // The player on an older version: some are on later ones.
  expect(elsewhereNote({ v1: [vrow("a", 1)], v3: [vrow("b", 2)] }, VERSIONS, "v2")).toBe("See 2 on other versions");
  expect(elsewhereNote({ v3: [vrow("b", 2)] }, VERSIONS, "v2")).toBe("See 1 on another version");
  expect(elsewhereNote({}, VERSIONS, "v2")).toBeNull();
  // The player's version isn't listed (deleted meanwhile): nothing to point from.
  expect(elsewhereNote(BY_VERSION, VERSIONS, "gone")).toBeNull();
  expect(elsewhereNote({ v2: [] }, VERSIONS, "v2")).toBeNull();
});

test("view counts: the player's version counts only while it's listed, as All versions does", () => {
  expect(commentViewCounts({ ...BY_VERSION, gone: [vrow("x", 1)] }, VERSIONS, "gone")).toEqual({ version: 0, all: 7, open: 3 });
});

test("reviewerName: a client's saved name wins over the one sent; the sent one only until there is one (#634)", () => {
  expect(reviewerName("A.B.", "X.Y.")).toBe("A.B.");
  expect(reviewerName("A.B.", "A.B.")).toBe("A.B.");
  expect(reviewerName(undefined, "X.Y.")).toBe("X.Y.");
  expect(reviewerName("", "X.Y.")).toBe("X.Y.");
  expect(reviewerName("   ", "X.Y.")).toBe("X.Y.");
  expect(reviewerName(42, "X.Y.")).toBe("X.Y."); // user metadata is anyone's JSON: only a string counts
  expect(reviewerName("  A.B. ", "X.Y.")).toBe("A.B."); // trimmed, as a typed name is
  expect(reviewerName("a".repeat(80), "X.Y.")).toBe("a".repeat(80));
  expect(reviewerName("a".repeat(81), "X.Y.")).toBe("X.Y."); // too long to save: the sent name, checked as usual
});

test("postedLine says where a posted comment went, under the box (#624)", () => {
  expect(postedLine(2_000, null)).toBe("Posted at 0:02.");
  expect(postedLine(42_000, 58_000)).toBe("Posted at 0:42–0:58.");
  expect(postedLine(null, null)).toBe("Posted on the whole mix.");
});

// #266: replies (ADR 0013 "Replies").
const PARENT = "33333333-3333-4333-8333-333333333333";

test("checkComment: a reply names its parent and carries no time", () => {
  expect(checkComment({ ...ok, atMs: null, parentId: PARENT })).toEqual({ ...ok, atMs: null, parentId: PARENT });
  for (const bad of [{ atMs: 1000 }, { atMs: 1000, endMs: 3000 }, { atMs: null, parentId: "nope" }, { atMs: null, parentId: 7 }]) {
    expect(checkComment({ ...ok, parentId: PARENT, ...bad }), JSON.stringify(bad)).toEqual({ error: "Invalid reply." });
  }
});

test("commentActions: a reply is edited and deleted by its author only, and has no Reply or Resolve (Q1)", () => {
  const reply = { ...open, parent_id: PARENT };
  for (const onCurrent of [CURRENT, NOT_CURRENT]) {
    expect(commentActions(reply, client, onCurrent)).toEqual({ reply: false, edit: true, resolve: false, delete: true });
    expect(commentActions(reply, studio, onCurrent)).toEqual({ reply: false, edit: true, resolve: false, delete: true });
    expect(commentActions({ ...reply, author_user_id: OTHER }, studio, onCurrent)).toEqual({
      reply: false,
      edit: false,
      resolve: false,
      delete: false,
    });
    expect(commentActions({ ...reply, author_user_id: OTHER }, client, onCurrent)).toEqual({
      reply: false,
      edit: false,
      resolve: false,
      delete: false,
    });
  }
});

test("commentActions: a deleted comment kept for its replies takes nothing, for anyone", () => {
  const gone = { ...open, author_user_id: null, deleted_at: "2026-12-20T10:00:00Z" };
  const none = { reply: false, edit: false, resolve: false, delete: false };
  expect(commentActions(gone, studio, CURRENT)).toEqual(none);
  expect(commentActions(gone, client, NOT_CURRENT)).toEqual(none);
});

test("commentActions: once the studio has replied, the author may resolve on the current version too (author confirms)", () => {
  expect(commentActions(open, client, CURRENT, true)).toEqual({ reply: true, edit: true, resolve: true, delete: true });
  expect(commentActions({ ...open, author_user_id: OTHER }, client, CURRENT, true).resolve).toBe(false);
});

test("repliesByParent and isNewReply: oldest first; New only for replies after the thread was resolved", () => {
  const reply = (id: string, created_at: string): CommentRow => ({ ...row(id, null, created_at), parent_id: PARENT });
  const by = repliesByParent([row(PARENT, 1000, "2026-12-01T10:00:00Z"), reply("b", "2026-12-01T12:00:00Z"), reply("a", "2026-12-01T11:00:00Z")]);
  expect(by.get(PARENT)?.map((r) => r.id)).toEqual(["a", "b"]);
  expect([...by.keys()]).toEqual([PARENT]);
  const parent = { resolved_at: "2026-12-01T11:30:00Z" };
  expect(isNewReply({ created_at: "2026-12-01T11:00:00Z" }, parent)).toBe(false);
  expect(isNewReply({ created_at: "2026-12-01T12:00:00Z" }, parent)).toBe(true);
  expect(isNewReply({ created_at: "2026-12-01T12:00:00Z" }, { resolved_at: null })).toBe(false);
});

test("views count threads: replies and deleted placeholders never count; Resolve all counts open threads", () => {
  const reply: CommentRow = { ...vrow("r1", null), parent_id: "c1" };
  const gone: CommentRow = { ...vrow("gone", 5000), body: null, deleted_at: "2026-12-01T12:00:00Z" };
  const by = { v1: [vrow("c1", 1000), vrow("c2", 2000, true), reply, gone] };
  expect(commentViewCounts(by, [v1], "v1")).toEqual({ version: 2, all: 2, open: 1 });
  expect(openThreadCount(by.v1)).toBe(1);
  expect(threadCount(by.v1)).toBe(2);
  expect(commentGroups(by, [v1], true)[0].comments.map((c) => c.id)).toEqual(["c1", "c2", "gone"]);
  expect(openComments(by, [v1]).map((r) => r.comment.id)).toEqual(["c1"]);
  expect(pinLabel(gone)).toBe("Comment deleted");
});
