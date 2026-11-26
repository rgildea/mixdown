// Review rules (ADR 0020, #93).
import { expect, test } from "@playwright/test";
import {
  endSentence,
  approveAll,
  approvedCount,
  hasDraft,
  nameList,
  parseReview,
  projectStatus,
  readDraft,
  reviewCounts,
  reviewNoteError,
  reviewSummary,
  trackStatus,
  type ReviewStatusRow,
} from "../src/lib/review-rules";

const S1 = "11111111-1111-4111-8111-111111111111";
const S2 = "22222222-2222-4222-8222-222222222222";
const V1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const V2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

test("parseReview: verdicts, trimmed note and name", () => {
  expect(
    parseReview({ verdicts: [{ songId: S1, versionId: V1, verdict: "approve" }], note: "  ", name: " J.M. " }),
  ).toEqual({ ok: true, value: { verdicts: [{ songId: S1, versionId: V1, verdict: "approve" }], note: null, name: "J.M." } });
  expect(parseReview({ verdicts: [], note: " Just a note ", name: "J" })).toEqual({
    ok: true,
    value: { verdicts: [], note: "Just a note", name: "J" },
  });
});

test("parseReview: refuses bad input", () => {
  const ok = { songId: S1, versionId: V1, verdict: "approve" };
  expect(parseReview(null).ok).toBe(false);
  expect(parseReview({ verdicts: "x", name: "J" }).ok).toBe(false);
  expect(parseReview({ verdicts: [{ ...ok, verdict: "love it" }], name: "J" }).ok).toBe(false);
  expect(parseReview({ verdicts: [{ ...ok, songId: "nope" }], name: "J" }).ok).toBe(false);
  expect(parseReview({ verdicts: [{ ...ok, versionId: 7 }], name: "J" }).ok).toBe(false);
  expect(parseReview({ verdicts: [ok, { ...ok, versionId: V2 }], name: "J" })).toEqual({ ok: false, error: "Invalid review." });
  expect(parseReview({ verdicts: [ok], name: "  " })).toEqual({ ok: false, error: "Enter your name." });
  expect(parseReview({ verdicts: [ok], name: "x".repeat(81) }).ok).toBe(false);
  expect(parseReview({ verdicts: [ok], name: "x".repeat(80) }).ok).toBe(true);
  expect(parseReview({ verdicts: [ok], note: "x".repeat(5001), name: "J" }).ok).toBe(false);
  expect(parseReview({ verdicts: [], note: "", name: "J" }).ok).toBe(false);
  expect(parseReview({ verdicts: [{ ...ok, verdict: "request_changes" }], note: " ", name: "J" })).toEqual({
    ok: false,
    error: "Add a note: you asked for changes.",
  });
});

test("reviewNoteError: empty review, and a note required for changes", () => {
  expect(reviewNoteError([], "")).toMatch(/at least one track/);
  expect(reviewNoteError([], "hi")).toBeNull();
  expect(reviewNoteError([{ verdict: "approve" }], "")).toBeNull();
  expect(reviewNoteError([{ verdict: "approve" }, { verdict: "request_changes" }], "")).toMatch(/note/);
  expect(reviewNoteError([{ verdict: "request_changes" }], "fix it")).toBeNull();
});

test("reviewCounts, reviewSummary and approveAll", () => {
  const c = reviewCounts([S1, S2, "x"], { [S1]: "approve", [S2]: "request_changes", other: "approve" });
  expect(c).toEqual({ approve: 1, requestChanges: 1, none: 1 });
  expect(reviewSummary(c)).toBe("Approve 1, request changes on 1.");
  expect(reviewSummary({ approve: 0, requestChanges: 2, none: 0 })).toBe("Request changes on 2.");
  expect(reviewSummary({ approve: 0, requestChanges: 0, none: 3 })).toBe("No verdicts, just your note.");
  expect(approveAll([S1, S2, "x"], { [S2]: "request_changes" })).toEqual({ [S1]: "approve", [S2]: "request_changes", x: "approve" });
});

test("readDraft keeps only picks on a track's current version", () => {
  const raw = JSON.stringify({
    picks: { [S1]: { versionId: V1, verdict: "approve" }, [S2]: { versionId: V1, verdict: "approve" }, x: { verdict: "approve" } },
    note: "n",
  });
  expect(readDraft(raw, { [S1]: V1, [S2]: V2 })).toEqual({ picks: { [S1]: { versionId: V1, verdict: "approve" } }, note: "n" });
  expect(readDraft(null, {})).toEqual({ picks: {}, note: "" });
  expect(readDraft("{not json", {})).toEqual({ picks: {}, note: "" });
  expect(readDraft(JSON.stringify({ picks: { [S1]: { versionId: V1, verdict: "meh" } } }), { [S1]: V1 }).picks).toEqual({});
  expect(hasDraft({ picks: {}, note: " " })).toBe(false);
  expect(hasDraft({ picks: {}, note: "x" })).toBe(true);
  expect(hasDraft({ picks: { [S1]: { versionId: V1, verdict: "approve" } }, note: "" })).toBe(true);
});

const row = (r: Partial<ReviewStatusRow>): ReviewStatusRow => ({
  song_id: S1,
  current_version_id: V2,
  current_version_number: 2,
  approved_version_number: null,
  approved_by: null,
  also_approved: [],
  requested_by: [],
  my_approval_id: null,
  ...r,
});

test("trackStatus: Approved wins, then changes requested, then in review", () => {
  expect(trackStatus(undefined)).toEqual({ kind: "none" });
  expect(trackStatus(row({ current_version_id: null }))).toEqual({ kind: "none" });
  expect(trackStatus(row({}))).toEqual({ kind: "review", approvedVersion: null, currentVersion: 2 });
  expect(trackStatus(row({ requested_by: ["K.", "K.", "J."] }))).toEqual({ kind: "changes", requestedBy: ["K.", "J."] });
  expect(trackStatus(row({ approved_by: "J.", also_approved: ["K."], requested_by: ["L."], approved_version_number: 2 }))).toEqual({
    kind: "approved",
    by: "J.",
    also: ["K."],
    requestedBy: ["L."],
  });
  expect(trackStatus(row({ approved_version_number: 1 }))).toEqual({ kind: "review", approvedVersion: 1, currentVersion: 2 });
  // The cache can point at a NEWER version than the current one (v1 made current again): not "in review" text.
  expect(trackStatus(row({ approved_version_number: 2, current_version_number: 2 }))).toEqual({
    kind: "review",
    approvedVersion: null,
    currentVersion: 2,
  });
  expect(trackStatus(row({ also_approved: null, requested_by: null, approved_by: "J." }))).toMatchObject({ also: [], requestedBy: [] });
  // A name never shows as also approving next to itself ("J.M. · also J.M.").
  expect(trackStatus(row({ approved_by: "J.", also_approved: ["J.", "K."] }))).toMatchObject({ also: ["K."] });
});

test("projectStatus and approvedCount ignore tracks with no mix", () => {
  const a = trackStatus(row({ approved_by: "J." }));
  const c = trackStatus(row({ requested_by: ["J."] }));
  const r = trackStatus(row({}));
  const n = trackStatus(undefined);
  expect(projectStatus([])).toEqual({ kind: "none" });
  expect(projectStatus([n])).toEqual({ kind: "none" });
  expect(projectStatus([a, a, n])).toEqual({ kind: "approved" });
  expect(projectStatus([a, c, r])).toEqual({ kind: "changes" });
  expect(projectStatus([a, r, r])).toEqual({ kind: "partial", approved: 1, total: 3 });
  expect(projectStatus([r, n])).toEqual({ kind: "review" });
  expect(approvedCount([a, r, n])).toBe("1 of 2 approved");
  expect(approvedCount([n])).toBeNull();
});

test("nameList", () => {
  expect(nameList([])).toBe("");
  expect(nameList(["J."])).toBe("J.");
  expect(nameList(["J.", "K."])).toBe("J. and K.");
  expect(nameList(["J.", "K.", "L."])).toBe("J., K. and L.");
});

test("endSentence never doubles a full stop", () => {
  expect(endSentence("Already approved by J.M.")).toBe("Already approved by J.M.");
  expect(endSentence("Already approved by Jo")).toBe("Already approved by Jo.");
  expect(endSentence("Hi!")).toBe("Hi!");
});
