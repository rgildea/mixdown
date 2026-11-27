// Submitted reviews (ADR 0020, #93): the rules shared by the review sheet, the review Route Handler and the studio's
// pages. The database enforces the same rules again (submit_review); these give the reviewer the error first.

import { isUuid } from "@/lib/comment-rules";

export type Verdict = "approve" | "request_changes";
export const NOTE_MAX = 5000;
export const TRACK_NOTE_MAX = 2000;
export const NAME_MAX = 80;

/** A verdict as sent: a change request carries its track note (what should change on that track). */
export type ReviewVerdict = { songId: string; versionId: string; verdict: Verdict; note?: string };
export type ReviewInput = { verdicts: ReviewVerdict[]; note: string | null; name: string };

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const id = (v: unknown): v is string => typeof v === "string" && isUuid(v);
const isVerdict = (v: unknown): v is Verdict => v === "approve" || v === "request_changes";

/**
 * A review as posted by the sheet. Each track marked Request changes needs its track note; the overall note is
 * optional. A note sent with an approval is dropped.
 */
export function parseReview(input: unknown): Parsed<ReviewInput> {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const name = typeof o.name === "string" ? o.name.trim() : "";
  const note = typeof o.note === "string" ? o.note.trim() : "";
  if (!Array.isArray(o.verdicts)) return { ok: false, error: "Invalid review." };
  const verdicts: ReviewVerdict[] = [];
  const seen = new Set<string>();
  for (const v of o.verdicts as unknown[]) {
    const r = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
    if (!id(r.songId) || !id(r.versionId) || !isVerdict(r.verdict) || seen.has(r.songId)) {
      return { ok: false, error: "Invalid review." };
    }
    seen.add(r.songId);
    if (r.verdict === "approve") {
      verdicts.push({ songId: r.songId, versionId: r.versionId, verdict: r.verdict });
      continue;
    }
    const trackNote = typeof r.note === "string" ? r.note.trim() : "";
    if (!trackNote) return { ok: false, error: TRACK_NOTE_MISSING };
    if (trackNote.length > TRACK_NOTE_MAX) {
      return { ok: false, error: `A track note must be ${TRACK_NOTE_MAX.toLocaleString("en-US")} characters or fewer.` };
    }
    verdicts.push({ songId: r.songId, versionId: r.versionId, verdict: r.verdict, note: trackNote });
  }
  if (name.length < 1) return { ok: false, error: "Enter your name." };
  if (name.length > NAME_MAX) return { ok: false, error: `Your name must be ${NAME_MAX} characters or fewer.` };
  if (note.length > NOTE_MAX) return { ok: false, error: `The note must be ${NOTE_MAX} characters or fewer.` };
  const noteError = reviewNoteError(verdicts, note);
  if (noteError) return { ok: false, error: noteError };
  return { ok: true, value: { verdicts, note: note || null, name } };
}

export const TRACK_NOTE_MISSING = "Say what should change on each track you request changes on.";
export const EMPTY_REVIEW = "Approve or request changes on at least one track, or write a note.";

/** Why this review can't be sent yet (nothing picked and no note), or null. Track notes: missingTrackNotes. */
export function reviewNoteError(verdicts: readonly unknown[], note: string): string | null {
  return verdicts.length === 0 && note.trim().length === 0 ? EMPTY_REVIEW : null;
}

/** The tracks marked Request changes whose track note is still empty, in the order given. */
export function missingTrackNotes(verdicts: readonly { songId: string; verdict: Verdict; note?: string }[]): string[] {
  return verdicts.filter((v) => v.verdict === "request_changes" && !(v.note ?? "").trim()).map((v) => v.songId);
}

export type ReviewCounts = { approve: number; requestChanges: number; none: number };

/** Counts for the review card: how many reviewable tracks got each verdict. */
export function reviewCounts(reviewable: readonly string[], picks: Readonly<Record<string, Verdict | undefined>>): ReviewCounts {
  let approve = 0;
  let requestChanges = 0;
  for (const id of reviewable) {
    if (picks[id] === "approve") approve++;
    else if (picks[id] === "request_changes") requestChanges++;
  }
  return { approve, requestChanges, none: reviewable.length - approve - requestChanges };
}

/** "Approve 3, request changes on 1." for the confirm step. */
export function reviewSummary(c: ReviewCounts): string {
  const parts = [c.approve && `approve ${c.approve}`, c.requestChanges && `request changes on ${c.requestChanges}`].filter(Boolean);
  if (!parts.length) return "Just your note, no tracks reviewed.";
  const s = parts.join(", ");
  return `${s[0].toUpperCase()}${s.slice(1)}.`;
}

/** Approve all: every reviewable track becomes Approve, Request changes included (the sheet offers Undo). */
export function approveAll(
  reviewable: readonly string[],
  picks: Readonly<Record<string, Verdict | undefined>>,
): Record<string, Verdict | undefined> {
  const next = { ...picks };
  for (const id of reviewable) next[id] = "approve";
  return next;
}

/** Approve all has something to do while any reviewable track isn't Approve. */
export const canApproveAll = (reviewable: readonly string[], picks: Readonly<Record<string, Verdict | undefined>>) =>
  reviewable.some((id) => picks[id] !== "approve");

// --- Draft kept in the browser, so moving between tracks (a page load) or a reload loses nothing ------------------

/** A pick's note is its track note (kept with Request changes; also kept on Approve, so Undo can bring it back). */
export type Draft = { picks: Record<string, { versionId: string; verdict: Verdict; note?: string }>; note: string };

export const draftKey = (projectId: string) => `mixdown:review:${projectId}`;

/**
 * Read a saved draft, keeping only picks for a track's CURRENT version: a pick made on a version that has since been
 * replaced is dropped (the reviewer hasn't heard the new one).
 */
export function readDraft(raw: string | null, current: Readonly<Record<string, string | null>>): Draft {
  const empty: Draft = { picks: {}, note: "" };
  if (!raw) return empty;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return empty;
  }
  const o = (parsed && typeof parsed === "object" ? parsed : {}) as Record<string, unknown>;
  const note = typeof o.note === "string" ? o.note.slice(0, NOTE_MAX) : "";
  const picks: Draft["picks"] = {};
  const raw2 = (o.picks && typeof o.picks === "object" ? o.picks : {}) as Record<string, unknown>;
  for (const [songId, p] of Object.entries(raw2)) {
    const r = (p && typeof p === "object" ? p : {}) as Record<string, unknown>;
    if (isVerdict(r.verdict) && typeof r.versionId === "string" && current[songId] === r.versionId) {
      picks[songId] = { versionId: r.versionId, verdict: r.verdict };
      if (typeof r.note === "string" && r.note) picks[songId].note = r.note.slice(0, TRACK_NOTE_MAX);
    }
  }
  return { picks, note };
}

/** A draft worth warning about on leaving: any pick or a note. */
export const hasDraft = (d: Draft) => Object.keys(d.picks).length > 0 || d.note.trim().length > 0;

// --- Status (from project_review_status) -----------------------------------------------------------------------------

export type ReviewStatusRow = {
  song_id: string;
  current_version_id: string | null;
  current_version_number: number | null;
  approved_version_number: number | null;
  approved_by: string | null;
  also_approved: string[] | null;
  requested_by: string[] | null;
  /** Who recorded the counting approval for the client (#178): a member's name for the studio, "the studio" for guests. */
  approved_recorder?: string | null;
  /** Open change requests on the current version with their track notes, oldest first; `recorder` as above. */
  requests?: { name: string; note: string; recorder?: string | null }[] | null;
  my_approval_id: string | null;
  /** Members only (#178): the current version's live approvals, to withdraw one at the client's request. */
  live_approvals?: { id: string; name: string }[] | null;
};

export type TrackStatus =
  | { kind: "none" } // no mix yet: nothing to review
  | { kind: "approved"; by: string; recordedBy: string | null; also: string[]; requestedBy: string[] }
  | { kind: "changes"; requestedBy: string[]; recordedBy: string | null }
  | { kind: "review"; approvedVersion: number | null; currentVersion: number | null };

/**
 * A track's status (ADR 0020): Approved when its current version has a counting approval, even if someone requested
 * changes on it too ("Approved wins"); else Changes requested while a request on the current version is open; else In
 * review, noting an older approved version ("Approved v3 · v4 in review").
 */
export function trackStatus(row: ReviewStatusRow | undefined): TrackStatus {
  if (!row || !row.current_version_id) return { kind: "none" };
  const requestedBy = unique(row.requested_by ?? []);
  if (row.approved_by) {
    const by = row.approved_by;
    return {
      kind: "approved",
      by,
      recordedBy: row.approved_recorder ?? null,
      also: unique(row.also_approved ?? []).filter((n) => n !== by),
      requestedBy,
    };
  }
  if (requestedBy.length) return { kind: "changes", requestedBy, recordedBy: sharedRecorder(row.requests ?? []) };
  const older =
    row.approved_version_number !== null &&
    row.current_version_number !== null &&
    row.approved_version_number !== row.current_version_number
      ? row.approved_version_number
      : null;
  return { kind: "review", approvedVersion: older, currentVersion: row.current_version_number };
}

/** The one recorder of every request, when they were all recorded by the same person (#178); else null. */
function sharedRecorder(requests: readonly { recorder?: string | null }[]): string | null {
  const who = unique(requests.map((r) => r.recorder ?? ""));
  return who.length === 1 && who[0] ? who[0] : null;
}

function unique(names: readonly string[]): string[] {
  return [...new Set(names)];
}

/** "J.", "J. and K.", "J., K. and L." */
export function nameList(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export type ProjectStatus =
  | { kind: "none" }
  | { kind: "approved" }
  | { kind: "changes" }
  | { kind: "partial"; approved: number; total: number }
  | { kind: "review" };

/**
 * A project's status for the studio (projects list, project header): Approved when every track with a mix is; Changes
 * requested when any track is (and isn't approved); "n of m approved" when some are; else In review. Tracks with no mix
 * don't count; a project with none has no status.
 */
export function projectStatus(statuses: readonly TrackStatus[]): ProjectStatus {
  const live = statuses.filter((s) => s.kind !== "none");
  if (!live.length) return { kind: "none" };
  const approved = live.filter((s) => s.kind === "approved").length;
  if (approved === live.length) return { kind: "approved" };
  if (live.some((s) => s.kind === "changes")) return { kind: "changes" };
  if (approved) return { kind: "partial", approved, total: live.length };
  return { kind: "review" };
}

/** "1 of 3 approved" for the project header (null when there's nothing to review). */
export function approvedCount(statuses: readonly TrackStatus[]): string | null {
  const live = statuses.filter((s) => s.kind !== "none");
  if (!live.length) return null;
  return `${live.filter((s) => s.kind === "approved").length} of ${live.length} approved`;
}

// --- Recording a review for the client (#178) ----------------------------------------------------------------------

export const ARRIVED_VIA = [
  { value: "email", label: "Email", phrase: "by email" },
  { value: "text", label: "Text message", phrase: "by text" },
  { value: "call", label: "Call", phrase: "on a call" },
  { value: "in_person", label: "In person", phrase: "in person" },
] as const;
export type ArrivedVia = (typeof ARRIVED_VIA)[number]["value"];

/** "by email" for the studio's Latest review card; null for an unknown or missing value. */
export function arrivedPhrase(v: string | null | undefined): string | null {
  return ARRIVED_VIA.find((a) => a.value === v)?.phrase ?? null;
}

/**
 * A review the studio records for its client, as posted by the record dialog: the client's review (parseReview, with
 * the client's name as the name) plus how it arrived, optional.
 */
export function parseRecordedReview(input: unknown): Parsed<ReviewInput & { arrivedVia: ArrivedVia | null }> {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const via = o.arrivedVia ?? null;
  if (via !== null && !ARRIVED_VIA.some((a) => a.value === via)) return { ok: false, error: "Invalid review." };
  const name = typeof o.clientName === "string" ? o.clientName : "";
  if (!name.trim()) return { ok: false, error: "Enter your client's name." };
  if (name.trim().length > NAME_MAX) return { ok: false, error: `The name must be ${NAME_MAX} characters or fewer.` };
  const review = parseReview({ ...o, name });
  if (!review.ok) return review;
  return { ok: true, value: { ...review.value, arrivedVia: via as ArrivedVia | null } };
}

/** The error code submit_review raises when a version is no longer current; its detail is the song id. */
export const STALE_VERSION = "MX409";

/** Ends a sentence that may close on a name with its own full stop ("J.M.") without doubling it. */
export function endSentence(s: string): string {
  return /[.!?]$/.test(s) ? s : `${s}.`;
}

// --- Times in a track note ("vocal buried at 1:21") ----------------------------------------------------------------

export type NotePart = { text: string } | { text: string; ms: number };

/**
 * Splits a note into text and timecodes (m:ss or h:mm:ss) so the studio can jump to them. A time is only a time when
 * it stands alone: "1:21" and "(1:21)" are, "11:30am" and "2:1" aren't. Times past the track's end (when known) stay text.
 */
export function noteParts(note: string, durationMs?: number | null): NotePart[] {
  const parts: NotePart[] = [];
  const re = /(?<![\w:])(?:(\d{1,2}):)?(\d{1,2}):([0-5]\d)(?![\w:])/g;
  let last = 0;
  for (const m of note.matchAll(re)) {
    const [whole, h, mm, ss] = m;
    if (h !== undefined && Number(mm) > 59) continue;
    const ms = ((Number(h ?? 0) * 60 + Number(mm)) * 60 + Number(ss)) * 1000;
    if (durationMs != null && ms > durationMs) continue;
    if (m.index > last) parts.push({ text: note.slice(last, m.index) });
    parts.push({ text: whole, ms });
    last = m.index + whole.length;
  }
  if (last < note.length) parts.push({ text: note.slice(last) });
  return parts;
}

/** Puts a time into a track note at the cursor, with a space on either side where it touches text. */
export function insertTime(note: string, at: number, time: string): { note: string; cursor: number } {
  const before = note.slice(0, at);
  const after = note.slice(at);
  const pre = before && !/\s$/.test(before) ? " " : "";
  const post = after && !/^\s/.test(after) ? " " : "";
  const next = `${before}${pre}${time}${post}${after}`;
  return { note: next, cursor: before.length + pre.length + time.length };
}

/** `?t=81` → 81000: where a link from a time in a change request starts the player. Anything else: null. */
export function startAt(t: string | string[] | undefined): number | null {
  const n = typeof t === "string" && /^\d{1,5}$/.test(t) ? Number(t) * 1000 : null;
  return n || null;
}
