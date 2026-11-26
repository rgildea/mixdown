// Submitted reviews (ADR 0020, #93): the rules shared by the review sheet, the review Route Handler and the studio's
// pages. The database enforces the same rules again (submit_review); these give the reviewer the error first.

import { isUuid } from "@/lib/comment-rules";

export type Verdict = "approve" | "request_changes";
export const NOTE_MAX = 5000;
export const NAME_MAX = 80;

export type ReviewVerdict = { songId: string; versionId: string; verdict: Verdict };
export type ReviewInput = { verdicts: ReviewVerdict[]; note: string | null; name: string };

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const id = (v: unknown): v is string => typeof v === "string" && isUuid(v);
const isVerdict = (v: unknown): v is Verdict => v === "approve" || v === "request_changes";

/** A review as posted by the sheet. The note is required when any track is marked Request changes. */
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
    verdicts.push({ songId: r.songId, versionId: r.versionId, verdict: r.verdict });
  }
  if (name.length < 1) return { ok: false, error: "Enter your name." };
  if (name.length > NAME_MAX) return { ok: false, error: `Your name must be ${NAME_MAX} characters or fewer.` };
  if (note.length > NOTE_MAX) return { ok: false, error: `The note must be ${NOTE_MAX} characters or fewer.` };
  const noteError = reviewNoteError(verdicts, note);
  if (noteError) return { ok: false, error: noteError };
  return { ok: true, value: { verdicts, note: note || null, name } };
}

/** Why this review can't be sent yet (empty, or changes requested without a note), or null. */
export function reviewNoteError(verdicts: readonly { verdict: Verdict }[], note: string): string | null {
  const hasNote = note.trim().length > 0;
  if (verdicts.length === 0 && !hasNote) return "Pick a verdict for at least one track, or write a note.";
  if (!hasNote && verdicts.some((v) => v.verdict === "request_changes")) return "Add a note: you asked for changes.";
  return null;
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
  if (!parts.length) return "No verdicts, just your note.";
  const s = parts.join(", ");
  return `${s[0].toUpperCase()}${s.slice(1)}.`;
}

/** Approve all: every reviewable track without a verdict becomes Approve; picks already made stay. */
export function approveAll(
  reviewable: readonly string[],
  picks: Readonly<Record<string, Verdict | undefined>>,
): Record<string, Verdict | undefined> {
  const next = { ...picks };
  for (const id of reviewable) next[id] ??= "approve";
  return next;
}

// --- Draft kept in the browser, so moving between tracks (a page load) or a reload loses nothing ------------------

export type Draft = { picks: Record<string, { versionId: string; verdict: Verdict }>; note: string };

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
  my_approval_id: string | null;
};

export type TrackStatus =
  | { kind: "none" } // no mix yet: nothing to review
  | { kind: "approved"; by: string; also: string[]; requestedBy: string[] }
  | { kind: "changes"; requestedBy: string[] }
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
    return { kind: "approved", by, also: unique(row.also_approved ?? []).filter((n) => n !== by), requestedBy };
  }
  if (requestedBy.length) return { kind: "changes", requestedBy };
  const older =
    row.approved_version_number !== null &&
    row.current_version_number !== null &&
    row.approved_version_number !== row.current_version_number
      ? row.approved_version_number
      : null;
  return { kind: "review", approvedVersion: older, currentVersion: row.current_version_number };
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

/** The error code submit_review raises when a version is no longer current; its detail is the song id. */
export const STALE_VERSION = "MX409";

/** Ends a sentence that may close on a name with its own full stop ("J.M.") without doubling it. */
export function endSentence(s: string): string {
  return /[.!?]$/.test(s) ? s : `${s}.`;
}
