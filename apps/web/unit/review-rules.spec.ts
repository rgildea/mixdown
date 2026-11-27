// Review rules (ADR 0020, #93).
import { expect, test } from "@playwright/test";
import {
  endSentence,
  approveAll,
  approvedCount,
  arrivedPhrase,
  parseRecordedReview,
  canApproveAll,
  EMPTY_REVIEW,
  insertTime,
  missingTrackNotes,
  noteParts,
  startAt,
  TRACK_NOTE_MISSING,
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
  // A change request needs its own track note; the overall note doesn't stand in for it.
  expect(parseReview({ verdicts: [{ ...ok, verdict: "request_changes" }], note: "overall", name: "J" })).toEqual({
    ok: false,
    error: TRACK_NOTE_MISSING,
  });
  expect(parseReview({ verdicts: [{ ...ok, verdict: "request_changes", note: "  " }], name: "J" }).ok).toBe(false);
  expect(parseReview({ verdicts: [{ ...ok, verdict: "request_changes", note: 7 }], name: "J" }).ok).toBe(false);
  expect(parseReview({ verdicts: [{ ...ok, verdict: "request_changes", note: "x".repeat(2001) }], name: "J" }).ok).toBe(false);
  expect(parseReview({ verdicts: [{ ...ok, verdict: "request_changes", note: "x".repeat(2000) }], name: "J" }).ok).toBe(true);
});

test("parseReview: a change request keeps its trimmed track note; an approval's note is dropped", () => {
  expect(
    parseReview({
      verdicts: [
        { songId: S1, versionId: V1, verdict: "request_changes", note: " Vocal at 1:21 " },
        { songId: S2, versionId: V2, verdict: "approve", note: "ignored" },
      ],
      name: "J",
    }),
  ).toEqual({
    ok: true,
    value: {
      verdicts: [
        { songId: S1, versionId: V1, verdict: "request_changes", note: "Vocal at 1:21" },
        { songId: S2, versionId: V2, verdict: "approve" },
      ],
      note: null,
      name: "J",
    },
  });
});

test("reviewNoteError: only an empty review; the overall note is optional", () => {
  expect(reviewNoteError([], "")).toBe(EMPTY_REVIEW);
  expect(reviewNoteError([], "  ")).toBe(EMPTY_REVIEW);
  expect(reviewNoteError([], "hi")).toBeNull();
  expect(reviewNoteError([{ verdict: "request_changes" }], "")).toBeNull();
});

test("missingTrackNotes: change requests without a track note, in order", () => {
  expect(
    missingTrackNotes([
      { songId: "a", verdict: "request_changes" },
      { songId: "b", verdict: "request_changes", note: " fix " },
      { songId: "c", verdict: "approve" },
      { songId: "d", verdict: "request_changes", note: "   " },
    ]),
  ).toEqual(["a", "d"]);
  expect(missingTrackNotes([])).toEqual([]);
});

test("reviewCounts, reviewSummary and approveAll", () => {
  const c = reviewCounts([S1, S2, "x"], { [S1]: "approve", [S2]: "request_changes", other: "approve" });
  expect(c).toEqual({ approve: 1, requestChanges: 1, none: 1 });
  expect(reviewSummary(c)).toBe("Approve 1, request changes on 1.");
  expect(reviewSummary({ approve: 0, requestChanges: 2, none: 0 })).toBe("Request changes on 2.");
  expect(reviewSummary({ approve: 0, requestChanges: 0, none: 3 })).toBe("Just your note, no tracks reviewed.");
});

test("approveAll sets every reviewable track to Approve, Request changes included", () => {
  expect(approveAll([S1, S2, "x"], { [S2]: "request_changes", other: "request_changes" })).toEqual({
    [S1]: "approve",
    [S2]: "approve",
    x: "approve",
    other: "request_changes",
  });
  expect(approveAll([], { [S1]: "request_changes" })).toEqual({ [S1]: "request_changes" });
});

test("canApproveAll: while any reviewable track isn't Approve", () => {
  expect(canApproveAll([S1, S2], { [S1]: "approve" })).toBe(true);
  expect(canApproveAll([S1, S2], { [S1]: "approve", [S2]: "request_changes" })).toBe(true);
  expect(canApproveAll([S1, S2], { [S1]: "approve", [S2]: "approve" })).toBe(false);
  expect(canApproveAll([S1], { [S1]: "approve", other: "request_changes" })).toBe(false);
  expect(canApproveAll([], {})).toBe(false);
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
  // A track note comes back with its pick (also on Approve, for Undo), cut to the limit; a non-text note is dropped.
  const withNote = (note: unknown) =>
    readDraft(JSON.stringify({ picks: { [S1]: { versionId: V1, verdict: "request_changes", note } } }), { [S1]: V1 }).picks[S1];
  expect(withNote("Vocal")).toEqual({ versionId: V1, verdict: "request_changes", note: "Vocal" });
  expect(withNote("x".repeat(2100))?.note).toHaveLength(2000);
  expect(withNote(7)).toEqual({ versionId: V1, verdict: "request_changes" });
  expect(withNote("")).toEqual({ versionId: V1, verdict: "request_changes" });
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
  expect(trackStatus(row({ requested_by: ["K.", "K.", "J."] }))).toEqual({ kind: "changes", requestedBy: ["K.", "J."], recordedBy: null });
  expect(trackStatus(row({ approved_by: "J.", also_approved: ["K."], requested_by: ["L."], approved_version_number: 2 }))).toEqual({
    kind: "approved",
    by: "J.",
    recordedBy: null,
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

test("noteParts: times in a note, and what isn't one", () => {
  expect(noteParts("Vocal buried at 1:21 and (3:02).")).toEqual([
    { text: "Vocal buried at " },
    { text: "1:21", ms: 81_000 },
    { text: " and (" },
    { text: "3:02", ms: 182_000 },
    { text: ")." },
  ]);
  expect(noteParts("1:02:03")).toEqual([{ text: "1:02:03", ms: 3_723_000 }]);
  expect(noteParts("0:00")).toEqual([{ text: "0:00", ms: 0 }]);
  expect(noteParts("12:30")).toEqual([{ text: "12:30", ms: 750_000 }]);
  // Not times: a seconds field past 59, one digit of seconds, glued to letters, a ratio, a clock with am/pm.
  for (const t of ["1:60", "2:1", "v1:21", "1:21am", "3:2:1", "1:21:", "16:9x"]) expect(noteParts(t)).toEqual([{ text: t }]);
  expect(noteParts("1:61:00")).toEqual([{ text: "1:61:00" }]);
  // Past the track's end stays text.
  expect(noteParts("at 4:13", 252_000)).toEqual([{ text: "at 4:13" }]);
  expect(noteParts("at 4:12", 252_000)).toEqual([{ text: "at " }, { text: "4:12", ms: 252_000 }]);
  expect(noteParts("")).toEqual([]);
  expect(noteParts("no times")).toEqual([{ text: "no times" }]);
});

test("insertTime: at the cursor, spaced from the words around it", () => {
  expect(insertTime("", 0, "1:21")).toEqual({ note: "1:21", cursor: 4 });
  expect(insertTime("Vocal at", 8, "1:21")).toEqual({ note: "Vocal at 1:21", cursor: 13 });
  expect(insertTime("Vocal at ", 9, "1:21")).toEqual({ note: "Vocal at 1:21", cursor: 13 });
  expect(insertTime("buried", 0, "1:21")).toEqual({ note: "1:21 buried", cursor: 4 });
  expect(insertTime("ab", 1, "0:05")).toEqual({ note: "a 0:05 b", cursor: 6 });
  expect(insertTime("a  b", 2, "0:05")).toEqual({ note: "a 0:05 b", cursor: 6 });
});

test("startAt: ?t= in whole seconds", () => {
  expect(startAt("81")).toBe(81_000);
  expect(startAt(undefined)).toBeNull();
  expect(startAt("0")).toBeNull();
  for (const t of ["", "-5", "1.5", "1e3", "123456", "abc"]) expect(startAt(t)).toBeNull();
  expect(startAt(["81", "90"])).toBeNull();
});

test("trackStatus: who recorded it for the client (#178)", () => {
  expect(trackStatus(row({ approved_by: "J.M.", approved_recorder: "R.G." }))).toMatchObject({ kind: "approved", by: "J.M.", recordedBy: "R.G." });
  expect(trackStatus(row({ approved_by: "J.M.", approved_recorder: null }))).toMatchObject({ recordedBy: null });
  // Change requests: a recorder only when every request was recorded by the same one.
  const req = (recorder: string | null) => ({ name: "J.M.", note: "Louder", recorder });
  expect(trackStatus(row({ requested_by: ["J.M."], requests: [req("R.G.")] }))).toMatchObject({ kind: "changes", recordedBy: "R.G." });
  expect(trackStatus(row({ requested_by: ["J.M.", "K."], requests: [req("R.G."), req("R.G.")] }))).toMatchObject({ recordedBy: "R.G." });
  expect(trackStatus(row({ requested_by: ["J.M.", "K."], requests: [req("R.G."), req(null)] }))).toMatchObject({ recordedBy: null });
  expect(trackStatus(row({ requested_by: ["J.M.", "K."], requests: [req("R.G."), req("the studio")] }))).toMatchObject({ recordedBy: null });
  expect(trackStatus(row({ requested_by: ["J.M."], requests: null }))).toMatchObject({ recordedBy: null });
});

test("parseRecordedReview: the client's review plus how it arrived (#178)", () => {
  const verdicts = [{ songId: S1, versionId: V1, verdict: "approve" }];
  expect(parseRecordedReview({ verdicts, note: " Great ", clientName: " J.M. ", arrivedVia: "email" })).toEqual({
    ok: true,
    value: { verdicts: [{ songId: S1, versionId: V1, verdict: "approve" }], note: "Great", name: "J.M.", arrivedVia: "email" },
  });
  expect(parseRecordedReview({ verdicts, clientName: "J.M." })).toMatchObject({ ok: true, value: { arrivedVia: null, note: null } });
  expect(parseRecordedReview({ verdicts, clientName: "J.M.", arrivedVia: null })).toMatchObject({ ok: true });
  expect(parseRecordedReview({ verdicts, clientName: "J.M.", arrivedVia: "fax" })).toEqual({ ok: false, error: "Invalid review." });
  expect(parseRecordedReview({ verdicts, clientName: "   " })).toEqual({ ok: false, error: "Enter your client's name." });
  expect(parseRecordedReview({ verdicts })).toEqual({ ok: false, error: "Enter your client's name." });
  expect(parseRecordedReview({ verdicts, clientName: "x".repeat(81) })).toEqual({ ok: false, error: "The name must be 80 characters or fewer." });
  // A `name` field can't stand in for the client's name.
  expect(parseRecordedReview({ verdicts, name: "J.M." })).toEqual({ ok: false, error: "Enter your client's name." });
  // The client's review rules still hold.
  expect(parseRecordedReview({ verdicts: [{ songId: S2, versionId: V2, verdict: "request_changes" }], clientName: "J.M." })).toEqual({
    ok: false,
    error: TRACK_NOTE_MISSING,
  });
  expect(parseRecordedReview({ verdicts: [], clientName: "J.M." })).toEqual({ ok: false, error: EMPTY_REVIEW });
  expect(parseRecordedReview(null)).toEqual({ ok: false, error: "Enter your client's name." });
});

test("arrivedPhrase", () => {
  expect(arrivedPhrase("email")).toBe("by email");
  expect(arrivedPhrase("in_person")).toBe("in person");
  expect(arrivedPhrase("call")).toBe("on a call");
  expect(arrivedPhrase(null)).toBe(null);
  expect(arrivedPhrase("fax")).toBe(null);
});
