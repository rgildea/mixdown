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
  EMPTY_REVIEW_SINGLE,
  commentsFromYou,
  say,
  openComments,
  resolvedProgress,
  allResolved,
  reasonMissing,
  reviewMode,
  requestsWithoutReason,
  trackIds,
  startAt,
  hasDraft,
  nameList,
  parseReview,
  readDraft,
  reviewCounts,
  reviewNoteError,
  reviewSummary,
  trackStatus,
  showsReviewNotes,
  actionLabel,
  groupRecord,
  recordSummary,
  recordTracks,
  recordedFor,
  shortHash,
  unplayedLine,
  unplayedNote,
  withdrawnLine,
  type RecordRow,
  recordReviews,
  reviewDecided,
  type ReviewStatusRow,
} from "../src/lib/review-rules";

const S1 = "11111111-1111-4111-8111-111111111111";
const S2 = "22222222-2222-4222-8222-222222222222";
const V1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const V2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

test("parseReview: verdicts, trimmed note and name", () => {
  expect(
    parseReview({ verdicts: [{ trackId: S1, versionId: V1, verdict: "approve" }], note: "  ", name: " J.M. " }),
  ).toEqual({ ok: true, value: { verdicts: [{ trackId: S1, versionId: V1, verdict: "approve" }], note: null, name: "J.M." } });
  expect(parseReview({ verdicts: [], note: " Just a note ", name: "J" })).toEqual({
    ok: true,
    value: { verdicts: [], note: "Just a note", name: "J" },
  });
});

test("parseReview: refuses bad input", () => {
  const ok = { trackId: S1, versionId: V1, verdict: "approve" };
  expect(parseReview(null).ok).toBe(false);
  expect(parseReview({ verdicts: "x", name: "J" }).ok).toBe(false);
  expect(parseReview({ verdicts: [{ ...ok, verdict: "love it" }], name: "J" }).ok).toBe(false);
  expect(parseReview({ verdicts: [{ ...ok, trackId: "nope" }], name: "J" }).ok).toBe(false);
  expect(parseReview({ verdicts: [{ ...ok, versionId: 7 }], name: "J" }).ok).toBe(false);
  expect(parseReview({ verdicts: [ok, { ...ok, versionId: V2 }], name: "J" })).toEqual({ ok: false, error: "Invalid review." });
  expect(parseReview({ verdicts: [ok], name: "  " })).toEqual({ ok: false, error: "Enter your name." });
  expect(parseReview({ verdicts: [ok], name: "x".repeat(81) }).ok).toBe(false);
  expect(parseReview({ verdicts: [ok], name: "x".repeat(80) }).ok).toBe(true);
  expect(parseReview({ verdicts: [ok], note: "x".repeat(5001), name: "J" }).ok).toBe(false);
  expect(parseReview({ verdicts: [], note: "", name: "J" }).ok).toBe(false);
  // A change request with no note parses: whether it has a reason (a comment) is the database's check (#292).
  expect(parseReview({ verdicts: [{ ...ok, verdict: "request_changes" }], name: "J" }).ok).toBe(true);
});

test("parseReview: a note on a verdict is dropped; track notes are gone (#292)", () => {
  expect(
    parseReview({
      verdicts: [
        { trackId: S1, versionId: V1, verdict: "request_changes", note: " Vocal at 1:21 " },
        { trackId: S2, versionId: V2, verdict: "approve", note: "ignored" },
      ],
      name: "J",
    }),
  ).toEqual({
    ok: true,
    value: {
      verdicts: [
        { trackId: S1, versionId: V1, verdict: "request_changes" },
        { trackId: S2, versionId: V2, verdict: "approve" },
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
  // A one-track project: no "at least one track" (#631).
  expect(reviewNoteError([], " \n ", true)).toBe(EMPTY_REVIEW_SINGLE);
  expect(reviewNoteError([{ verdict: "approve" }], "", true)).toBeNull();
  expect(EMPTY_REVIEW).toBe("Approve or request changes on at least one track, or add an overall note.");
  expect(EMPTY_REVIEW_SINGLE).toBe("Approve or request changes, or add an overall note.");
});

test("requestsWithoutReason: change requests with no comment from the reviewer (#292, #637, #639)", () => {
  const verdicts = [
    { trackId: "a", verdict: "request_changes" as const },
    { trackId: "b", verdict: "request_changes" as const },
    { trackId: "c", verdict: "approve" as const },
    { trackId: "d", verdict: "request_changes" as const },
  ];
  expect(requestsWithoutReason(verdicts, { b: 2, c: 0, d: 0 })).toEqual(["a", "d"]);
  expect(requestsWithoutReason(verdicts, {})).toEqual(["a", "b", "d"]);
  // One comment each is enough.
  expect(requestsWithoutReason(verdicts, { a: 1, b: 1, d: 1 })).toEqual([]);
  // An approval never needs one.
  expect(requestsWithoutReason([{ trackId: "c", verdict: "approve" }], {})).toEqual([]);
  expect(requestsWithoutReason([], {})).toEqual([]);
});

test("comment count phrases", () => {
  expect(commentsFromYou(1)).toBe("1 comment from you");
  expect(commentsFromYou(2)).toBe("2 comments from you");
  expect(`${commentsFromYou(1)} ${say(1)}`).toBe("1 comment from you says");
  expect(`${commentsFromYou(2)} ${say(2)}`).toBe("2 comments from you say");
  expect(openComments(1)).toBe("1 open comment");
  expect(openComments(3)).toBe("3 open comments");
  expect(resolvedProgress(3, 2)).toBe("2 of 5 comments resolved");
  expect(allResolved(1)).toBe("The comment is resolved");
  expect(allResolved(5)).toBe("All 5 comments are resolved");
  expect(reasonMissing("Overpass")).toBe(
    "Say what should change: leave a comment on Overpass (it can be for the whole mix).",
  );
});

test("trackIds: the track ids in a refusal's detail, else undefined", () => {
  expect(trackIds(`${S1},${S2}`)).toEqual([S1, S2]);
  expect(trackIds(S1)).toEqual([S1]);
  expect(trackIds("")).toBeUndefined();
  expect(trackIds(null)).toBeUndefined();
  expect(trackIds(undefined)).toBeUndefined();
  expect(trackIds(`${S1},nope`)).toBeUndefined();
});

test("reviewCounts, reviewSummary and approveAll", () => {
  const c = reviewCounts([S1, S2, "x"], { [S1]: "approve", [S2]: "request_changes", other: "approve" });
  expect(c).toEqual({ approve: 1, requestChanges: 1, none: 1 });
  // A sent change request isn't to go (#774), unless the draft picks something else for it.
  expect(reviewCounts([S1, S2, "x"], {}, new Set([S1, S2]))).toEqual({ approve: 0, requestChanges: 0, none: 1 });
  expect(reviewCounts([S1, S2, "x"], { [S1]: "approve" }, new Set([S1, S2]))).toEqual({ approve: 1, requestChanges: 0, none: 1 });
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
  // A track note saved before #292 is dropped; the pick stays.
  const withNote = (note: unknown) =>
    readDraft(JSON.stringify({ picks: { [S1]: { versionId: V1, verdict: "request_changes", note } } }), { [S1]: V1 }).picks[S1];
  expect(withNote("Vocal")).toEqual({ versionId: V1, verdict: "request_changes" });
  expect(hasDraft({ picks: {}, note: " " })).toBe(false);
  expect(hasDraft({ picks: {}, note: "x" })).toBe(true);
  expect(hasDraft({ picks: { [S1]: { versionId: V1, verdict: "approve" } }, note: "" })).toBe(true);
});

const row = (r: Partial<ReviewStatusRow>): ReviewStatusRow => ({
  track_id: S1,
  current_version_id: V2,
  current_version_number: 2,
  approved_version_number: null,
  approved_by: null,
  also_approved: [],
  requested_by: [],
  my_approval_id: null,
  my_last_verdict: null,
  my_last_version_number: null,
  my_last_verdict_at: null,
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

test("approvedCount ignores tracks with no mix", () => {
  const a = trackStatus(row({ approved_by: "J." }));
  const r = trackStatus(row({}));
  const n = trackStatus(undefined);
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
  const verdicts = [{ trackId: S1, versionId: V1, verdict: "approve" }];
  expect(parseRecordedReview({ verdicts, note: " Great ", clientName: " J.M. ", arrivedVia: "email" })).toEqual({
    ok: true,
    value: { verdicts: [{ trackId: S1, versionId: V1, verdict: "approve" }], note: "Great", name: "J.M.", arrivedVia: "email" },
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

// --- The approval record (#235) ----------------------------------------------------------------------------------------

const W = { name: "D.K.", approved_at: "2026-11-30T18:40:00Z", withdrawn_at: "2026-12-01T09:02:00Z" };

test("withdrawnLine: only for the current version the page shows", () => {
  expect(withdrawnLine(undefined, V2)).toBeNull();
  expect(withdrawnLine(row({}), V2)).toBeNull();
  expect(withdrawnLine(row({ withdrawn: null }), V2)).toBeNull();
  expect(withdrawnLine(row({ withdrawn: W }), V2)).toEqual(W);
  // Another version became current after the status was read: the line belonged to the old one.
  expect(withdrawnLine(row({ withdrawn: W }), V1)).toBeNull();
  expect(withdrawnLine(row({ withdrawn: W }), null)).toBeNull();
});

let n = 0;
const rec = (r: Partial<RecordRow>): RecordRow => ({
  action_id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
  track_id: S1,
  version_number: 2,
  action: "approve",
  created_at: "2026-11-29T10:14:00Z",
  display_name: "J.M.",
  recorder: null,
  note: null,
  file_sha256: null,
  withdrawn_at: null,
  withdrawn_by: null,
  submission_id: null,
  unplayed: false,
  ...r,
});

test("unplayedLine: only the verdict the status shows, naming who had no play (#956)", () => {
  const by = (name: string, unplayed?: boolean) => ({ id: name, name, unplayed });
  const approved = (...live_approvals: ReturnType<typeof by>[]) => row({ approved_by: live_approvals[0].name, live_approvals });
  expect(unplayedLine(undefined)).toBeNull();
  expect(unplayedLine(row({}))).toBeNull();
  expect(unplayedLine(approved(by("J.M.", false)))).toBeNull();
  expect(unplayedLine(approved(by("J.M.")))).toBeNull(); // a client's rows don't say
  expect(unplayedLine(approved(by("J.M.", true)))).toBe("Approved, but no play of v2 is recorded. Check with J.M.");
  expect(unplayedLine(approved(by("K.", false), by("Ana", true)))).toBe("Approved, but no play of v2 is recorded. Check with Ana.");
  expect(unplayedLine(approved(by("Ana", true), by("J.M.", true), by("Ana", true)))).toBe(
    "Approved, but no play of v2 is recorded. Check with Ana and J.M.",
  );
  const asked = { requested_by: ["Ana"], requests: [by("Ana", true)] };
  expect(unplayedLine(row(asked))).toBe("Asked for changes, but no play of v2 is recorded. Check with Ana.");
  // Approved wins: a request beside a played approval isn't the status.
  expect(unplayedLine({ ...approved(by("J.M.", false)), ...asked })).toBeNull();
});

test("unplayedNote: under a verdict on the record, gone once withdrawn (#956)", () => {
  expect(unplayedNote(rec({}))).toBeNull();
  expect(unplayedNote(rec({ unplayed: true }))).toBe("No play of v2 was recorded before this. Check with J.M.");
  expect(unplayedNote(rec({ unplayed: true, withdrawn_at: "2026-12-26T00:00:00Z", withdrawn_by: "J.M." }))).toBeNull();
});

test("groupRecord: per track in the given tracks, oldest first; unknown tracks dropped", () => {
  const late = rec({ created_at: "2026-11-30T00:00:00Z" });
  const early = rec({ created_at: "2026-11-27T00:00:00Z" });
  const other = rec({ track_id: S2 });
  const stray = rec({ track_id: "33333333-3333-4333-8333-333333333333" });
  const g = groupRecord([late, other, early, stray], [S1, S2]);
  expect(g.get(S1)).toEqual([early, late]);
  expect(g.get(S2)).toEqual([other]);
  expect([...g.keys()]).toEqual([S1, S2]);
  // Same time: the action id breaks the tie, so the order is stable.
  const t1 = rec({ action_id: "b0000000-0000-4000-8000-000000000000", created_at: "2026-11-27T00:00:00Z" });
  const t0 = rec({ action_id: "a0000000-0000-4000-8000-000000000000", created_at: "2026-11-27T00:00:00Z" });
  expect(groupRecord([t1, t0], [S1]).get(S1)).toEqual([t0, t1]);
  expect(groupRecord([], [S1]).get(S1)).toEqual([]);
});

test("shortHash: first 6 and last 4 hex; short or missing hashes as they are", () => {
  expect(shortHash("4c1e9a3f0b77d21e9c5a68e4f1d2a0b3c9e87f6512d4a8b0e3c1f9d7a6b507d2")).toBe("4c1e9a…07d2");
  expect(shortHash(null)).toBeNull();
  expect(shortHash("")).toBeNull();
  expect(shortHash("abcdef123456")).toBe("abcdef123456");
});

test("actionLabel and recordedFor", () => {
  expect(actionLabel("approve")).toBe("Approved");
  expect(actionLabel("request_changes")).toBe("Changes requested");
  expect(recordedFor(rec({}))).toBeNull();
  expect(recordedFor(rec({ recorder: "R.G." }))).toBe("Recorded by R.G. for J.M.");
  expect(recordedFor(rec({ recorder: "the studio" }))).toBe("Recorded by the studio for J.M.");
});

test("recordSummary: approved names the counting approval and when it was given", () => {
  const withdrawn = rec({ display_name: "J.M.", created_at: "2026-11-28T00:00:00Z", withdrawn_at: "2026-11-28T01:00:00Z" });
  const counting = rec({ display_name: "J.M.", created_at: "2026-11-29T10:14:00Z" });
  const recordedSameName = rec({ display_name: "J.M.", recorder: "R.G.", created_at: "2026-11-27T00:00:00Z" });
  const older = rec({ display_name: "J.M.", version_number: 1, created_at: "2026-11-26T00:00:00Z" });
  expect(recordSummary(row({ approved_by: "J.M." }), [older, recordedSameName, withdrawn, counting])).toEqual({
    kind: "approved",
    version: 2,
    by: "J.M.",
    guest: true,
    approvedAt: counting.created_at,
    requestedBy: [],
  });
  // Recorded by the studio: not a guest, and the recorded row is the one that counts.
  expect(recordSummary(row({ approved_by: "J.M.", approved_recorder: "R.G." }), [recordedSameName, counting])).toEqual({
    kind: "approved",
    version: 2,
    by: "J.M.",
    guest: false,
    approvedAt: recordedSameName.created_at,
    requestedBy: [],
  });
  // Approved wins, but an open change request on the same version still shows.
  expect(recordSummary(row({ approved_by: "J.M.", requested_by: ["K.", "K."] }), [counting])).toMatchObject({
    kind: "approved",
    requestedBy: ["K."],
  });
  // No matching row (shouldn't happen): no date rather than a wrong one.
  expect(recordSummary(row({ approved_by: "K." }), [counting])).toMatchObject({ kind: "approved", approvedAt: null });
});

test("recordSummary: changes requested, in review with or without history, no mix", () => {
  expect(recordSummary(row({ requested_by: ["D.K."] }), [])).toEqual({ kind: "changes", version: 2 });
  expect(recordSummary(undefined, [])).toEqual({ kind: "none" });
  expect(recordSummary(row({ current_version_id: null }), [])).toEqual({ kind: "none" });
  expect(recordSummary(row({}), [])).toEqual({ kind: "review", earlier: null, version: 2 });
  // v1 had a change request; v2 is new: "Changes requested on v1 · v2 not reviewed yet".
  const asked = rec({ action: "request_changes", version_number: 1 });
  expect(recordSummary(row({}), [asked])).toEqual({ kind: "review", earlier: { action: "request_changes", version: 1 }, version: 2 });
  // An older approval still counted by the cache wins over a later request on an even older version.
  expect(recordSummary(row({ approved_version_number: 1 }), [asked])).toEqual({
    kind: "review",
    earlier: { action: "approve", version: 1 },
    version: 2,
  });
  // A withdrawn approval on an older version isn't the earlier verdict.
  const gone = rec({ version_number: 1, created_at: "2026-11-30T00:00:00Z", withdrawn_at: "2026-11-30T01:00:00Z" });
  expect(recordSummary(row({}), [asked, gone])).toEqual({ kind: "review", earlier: { action: "request_changes", version: 1 }, version: 2 });
  expect(recordSummary(row({}), [gone])).toEqual({ kind: "review", earlier: null, version: 2 });
  // A withdrawn approval of the current version leaves it in review with no earlier verdict.
  expect(recordSummary(row({}), [rec({ withdrawn_at: "2026-11-30T01:00:00Z" })])).toEqual({ kind: "review", earlier: null, version: 2 });
});

test("recordTracks: project order and numbers; tracks with no mix and no reviews are left out", () => {
  const tracks = [
    { id: S1, title: "Headlights", hasVersion: true },
    { id: "33333333-3333-4333-8333-333333333333", title: "Empty", hasVersion: false },
    { id: S2, title: "Overpass", hasVersion: true },
  ];
  const r1 = rec({ track_id: S2, action: "request_changes" });
  const out = recordTracks(tracks, [row({ track_id: S2, requested_by: ["D.K."] }), row({})], [r1]);
  expect(out.map((t) => [t.title, t.index, t.rows.length, t.summary.kind])).toEqual([
    ["Headlights", 0, 0, "review"],
    ["Overpass", 2, 1, "changes"],
  ]);
});

test("recordReviews: each review once, newest first, its tracks counted per verdict and its note once (#466)", () => {
  const A = "aaaaaaaa-0000-4000-8000-000000000001";
  const B = "bbbbbbbb-0000-4000-8000-000000000002";
  const note = "Really close now.";
  const rows = [
    rec({ submission_id: A, track_id: S1, action: "request_changes", note, created_at: "2026-12-04T01:39:00Z" }),
    rec({ submission_id: A, track_id: S2, action: "approve", note, created_at: "2026-12-04T01:39:00Z", withdrawn_at: "2026-12-04T02:00:00Z" }),
    rec({ submission_id: B, display_name: "J.M.", recorder: "R.G.", created_at: "2026-12-04T03:00:00Z" }),
    rec({ submission_id: null, display_name: "K.", created_at: "2026-11-01T00:00:00Z", action_id: "00000000-0000-4000-8000-0000000000ff" }),
  ];
  const out = recordReviews(rows);
  expect(out.map((r) => r.id)).toEqual([B, A, "action:00000000-0000-4000-8000-0000000000ff"]); // newest first
  expect(out[1]).toEqual({ id: A, at: "2026-12-04T01:39:00Z", name: "J.M.", recorder: null, approved: 1, changes: 1, note });
  expect(out[0]).toMatchObject({ name: "J.M.", recorder: "R.G.", approved: 1, changes: 0, note: null });
  expect(out[2]).toMatchObject({ name: "K.", approved: 1, changes: 0 });
  expect(recordReviews([])).toEqual([]);
  // The same track twice in one review counts once.
  expect(recordReviews([rec({ submission_id: A }), rec({ submission_id: A })])[0]).toMatchObject({ approved: 1 });
  // A guest who can't see the note: none.
  expect(recordReviews([rec({ submission_id: A })])[0].note).toBeNull();
});

test("reviewDecided: the tracks and what the review decided", () => {
  expect(reviewDecided({ approved: 2, changes: 2 })).toBe("4 tracks: 2 approved, 2 changes requested");
  expect(reviewDecided({ approved: 3, changes: 0 })).toBe("3 tracks: 3 approved");
  expect(reviewDecided({ approved: 0, changes: 2 })).toBe("2 tracks: 2 changes requested");
  expect(reviewDecided({ approved: 1, changes: 0 })).toBe("Approved");
  expect(reviewDecided({ approved: 0, changes: 1 })).toBe("Changes requested");
});

test("showsReviewNotes: only once a review has a note (#584)", () => {
  expect(showsReviewNotes([], 0)).toBe(false);
  expect(showsReviewNotes([{ note: null }], 1)).toBe(false);
  expect(showsReviewNotes([{ note: null }, { note: "  " }], 2)).toBe(false);
  // The latest has none, an earlier one has: the block shows ("No note", then Earlier reviews).
  expect(showsReviewNotes([{ note: null }, { note: "Finals by Friday?" }], 2)).toBe(true);
  // More reviews than shown: one of them may have a note.
  expect(showsReviewNotes([{ note: null }], 51)).toBe(true);
});

test("reviewMode: status for whoever can't review, sent once a review is on record, reviewing while changing it (#624)", () => {
  const base = { canReview: true, commentsOff: false, sentAt: null, dirty: false, changing: false, waiting: false };
  expect(reviewMode(base)).toBe("reviewing");
  expect(reviewMode({ ...base, canReview: false, sentAt: "2026-12-10T03:44:00Z" })).toBe("status");
  expect(reviewMode({ ...base, commentsOff: true })).toBe("status");
  const sent = { ...base, sentAt: "2026-12-10T03:44:00Z" };
  expect(reviewMode(sent)).toBe("sent");
  // A pick on a new mix, or Change, opens the review again; nothing on record yet stays reviewing.
  expect(reviewMode({ ...sent, dirty: true })).toBe("reviewing");
  expect(reviewMode({ ...sent, changing: true })).toBe("reviewing");
  // Back to a new mix (#927): it waits, with or without another verdict on record, until they pick something.
  expect(reviewMode({ ...sent, waiting: true })).toBe("waiting");
  expect(reviewMode({ ...base, waiting: true })).toBe("waiting");
  expect(reviewMode({ ...sent, waiting: true, dirty: true })).toBe("reviewing");
  expect(reviewMode({ ...sent, waiting: true, changing: true })).toBe("reviewing");
  expect(reviewMode({ ...sent, waiting: true, commentsOff: true })).toBe("status");
});
