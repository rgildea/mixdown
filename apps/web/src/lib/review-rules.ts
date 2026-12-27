// Submitted reviews (ADR 0020, #93): the rules shared by the review sheet, the review Server Actions and the studio's
// pages. The database enforces the same rules again (submit_review); these give the reviewer the error first.

import { isUuid } from "@/lib/comment-rules";

export type Verdict = "approve" | "request_changes";
export const NOTE_MAX = 5000;
export const NAME_MAX = 80;

/** A verdict as sent. What should change is said in comments or the overall note (#292), never on the verdict. */
export type ReviewVerdict = { trackId: string; versionId: string; verdict: Verdict };
export type ReviewInput = { verdicts: ReviewVerdict[]; note: string | null; name: string };

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const id = (v: unknown): v is string => typeof v === "string" && isUuid(v);
const isVerdict = (v: unknown): v is Verdict => v === "approve" || v === "request_changes";

/**
 * A review as posted by the sheet: a verdict per track and an optional overall note. Whether each Request changes has
 * a reason (the caller's comment on that version, never the note, #637, #639) needs the comments, so the database checks it
 * (submit_review, #292) and the sheet checks first with requestsWithoutReason.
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
    if (!id(r.trackId) || !id(r.versionId) || !isVerdict(r.verdict) || seen.has(r.trackId)) {
      return { ok: false, error: "Invalid review." };
    }
    seen.add(r.trackId);
    verdicts.push({ trackId: r.trackId, versionId: r.versionId, verdict: r.verdict });
  }
  if (name.length < 1) return { ok: false, error: "Enter your name." };
  if (name.length > NAME_MAX) return { ok: false, error: `Your name must be ${NAME_MAX} characters or fewer.` };
  if (note.length > NOTE_MAX) return { ok: false, error: `The note must be ${NOTE_MAX} characters or fewer.` };
  const noteError = reviewNoteError(verdicts, note);
  if (noteError) return { ok: false, error: noteError };
  return { ok: true, value: { verdicts, note: note || null, name } };
}

/** Under a Request changes row with no reason yet (mockup 2, #292): a comment on that track (#637). */
export const reasonMissing = (title: string) =>
  `Say what should change: leave a comment on ${title} (it can be for the whole mix).`;
/** Under the open track's verdict in the player (#624, review C6): the comment box is right below it. */
export const REASON_BELOW = "Say what should change in a comment below. It can be for the whole mix.";
export const EMPTY_REVIEW = "Approve or request changes on at least one track, or add an overall note.";
/** The same on a one-track project, which has no "track" to pick among (#631). */
export const EMPTY_REVIEW_SINGLE = "Approve or request changes, or add an overall note.";

/** Why this review can't be sent yet (nothing picked and no note), or null. Reasons: requestsWithoutReason. */
export function reviewNoteError(verdicts: readonly unknown[], note: string, single = false): string | null {
  if (verdicts.length > 0 || note.trim().length > 0) return null;
  return single ? EMPTY_REVIEW_SINGLE : EMPTY_REVIEW;
}

/**
 * The tracks marked Request changes that have no reason yet, in the order given (#292, #637, as submit_review): those
 * where the reviewer has no comment on the track's current version; the overall note never counts (#639: with the
 * link's switch off there's no review at all).
 * `mine` counts the reviewer's own comments (resolved or not) on each track's current version.
 */
export function requestsWithoutReason(
  verdicts: readonly { trackId: string; verdict: Verdict }[],
  mine: Readonly<Record<string, number>>,
): string[] {
  const asking = verdicts.filter((v) => v.verdict === "request_changes");
  return asking.filter((v) => !(mine[v.trackId] > 0)).map((v) => v.trackId);
}

/** "2 open comments" / "1 open comment": the studio's fix list on a track's current version (#292). */
export const openComments = (n: number) => `${n} open ${n === 1 ? "comment" : "comments"}`;

/** "2 of 5 comments resolved": how far the studio is through a change request's comments (#773). */
export const resolvedProgress = (open: number, resolved: number) => `${resolved} of ${open + resolved} comments resolved`;

/** Every comment on the version is resolved (#773): "The comment is resolved" / "All 5 comments are resolved". */
export const allResolved = (n: number) => (n === 1 ? "The comment is resolved" : `All ${n} comments are resolved`);

/** "2 comments from you" / "1 comment from you": a reviewer's own comments on a track's current version. */
export const commentsFromYou = (n: number) => `${n} ${n === 1 ? "comment" : "comments"} from you`;

/** The verb after commentsFromYou(n) (#772): "1 comment from you says", "2 comments from you say". */
export const say = (n: number) => (n === 1 ? "says" : "say");

export type ReviewCounts = { approve: number; requestChanges: number; none: number };

/**
 * Counts for the review card: how many reviewable tracks got each verdict in this draft, and how many are still to go.
 * A track whose current version already has the reviewer's sent change request (`sent`, #774) isn't to go: changing a
 * sent review starts from an empty draft, and that track has had its say.
 */
export function reviewCounts(
  reviewable: readonly string[],
  picks: Readonly<Record<string, Verdict | undefined>>,
  sent: ReadonlySet<string> = new Set(),
): ReviewCounts {
  let approve = 0;
  let requestChanges = 0;
  let none = 0;
  for (const id of reviewable) {
    if (picks[id] === "approve") approve++;
    else if (picks[id] === "request_changes") requestChanges++;
    else if (!sent.has(id)) none++;
  }
  return { approve, requestChanges, none };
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

/** The reviewer's picks per track and their overall note. (Drafts saved before #292 may hold a track note: dropped.) */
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
  for (const [trackId, p] of Object.entries(raw2)) {
    const r = (p && typeof p === "object" ? p : {}) as Record<string, unknown>;
    if (isVerdict(r.verdict) && typeof r.versionId === "string" && current[trackId] === r.versionId) {
      picks[trackId] = { versionId: r.versionId, verdict: r.verdict };
    }
  }
  return { picks, note };
}

/** A draft worth warning about on leaving: any pick or a note. */
export const hasDraft = (d: Draft) => Object.keys(d.picks).length > 0 || d.note.trim().length > 0;

// --- Status (from project_review_status) -----------------------------------------------------------------------------

export type ReviewStatusRow = {
  track_id: string;
  current_version_id: string | null;
  current_version_number: number | null;
  approved_version_number: number | null;
  approved_by: string | null;
  also_approved: string[] | null;
  requested_by: string[] | null;
  /** Who recorded the counting approval for the client (#178): a member's name for the studio, "the studio" for guests. */
  approved_recorder?: string | null;
  /** Open change requests on the current version, oldest first; `recorder` as above. No note since #292: comments say why. */
  requests?: { name: string; recorder?: string | null; unplayed?: boolean }[] | null;
  my_approval_id: string | null;
  /**
   * Members only (#178): the current version's live approvals, to withdraw one at the client's request. `unplayed` (#956,
   * also on `requests`): the client had no play of this version recorded when they sent it.
   */
  live_approvals?: { id: string; name: string; unplayed?: boolean }[] | null;
  /** The latest withdrawn approval of the current version (#235): who approved, and when it was given and withdrawn. */
  withdrawn?: Withdrawn | null;
  /** The caller's own latest verdict on the current version, and when (#583): the folded review line after release. */
  my_verdict?: string | null;
  my_verdict_at?: string | null;
  /** The caller's own latest verdict on the newest version they reviewed, up to the current one (#927). */
  my_last_verdict: Verdict | "withdrawn" | null;
  my_last_version_number: number | null;
  my_last_verdict_at: string | null;
};

/** project_review_status.withdrawn (#235). */
export type Withdrawn = { name: string; approved_at: string; withdrawn_at: string };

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

/** "1 of 3 approved" for the approval record (null when there's nothing to review). */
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

/** The track ids in a "say what should change" refusal's detail (#292: comma-separated), or undefined for any other detail. */
export function trackIds(details: string | null | undefined): string[] | undefined {
  const ids = (details ?? "").split(",").filter(Boolean);
  return ids.length > 0 && ids.every(isUuid) ? ids : undefined;
}

/** The error code submit_review raises when a version is no longer current; its detail is the track id. */
export const STALE_VERSION = "MX409";

/** Ends a sentence that may close on a name with its own full stop ("J.M.") without doubling it. */
export function endSentence(s: string): string {
  return /[.!?]$/.test(s) ? s : `${s}.`;
}

/** `?t=81` → 81000: where a link from a time in a change request starts the player. Anything else: null. */
export function startAt(t: string | string[] | undefined): number | null {
  const n = typeof t === "string" && /^\d{1,5}$/.test(t) ? Number(t) * 1000 : null;
  return n || null;
}

// --- The approval record (#235) ----------------------------------------------------------------------------------------

/** One row of project_approval_record: an approval or a change request, a withdrawal folded into its approval. */
export type RecordRow = {
  action_id: string;
  track_id: string;
  version_number: number;
  action: Verdict;
  created_at: string;
  display_name: string;
  /** Who recorded it for the client (#178), as the viewer may see it; null when the reviewer acted themselves. */
  recorder: string | null;
  note: string | null;
  file_sha256: string | null;
  withdrawn_at: string | null;
  withdrawn_by: string | null;
  /** The review it came in (#466): one review's rows share it. Null only for an action from before reviews had ids. */
  submission_id: string | null;
  /** The client had no play of this version recorded when they sent it (#956). Always false for a guest. */
  unplayed: boolean;
};

/** The withdrawn line for a track (#235): only while the status row's current version is the one shown. */
export function withdrawnLine(row: ReviewStatusRow | undefined, currentVersionId: string | null): Withdrawn | null {
  if (!row?.withdrawn || !currentVersionId || row.current_version_id !== currentVersionId) return null;
  return row.withdrawn;
}

const checkWith = (names: readonly string[]) => endSentence(`Check with ${nameList(unique(names))}`);

/**
 * The studio's caution under a track (#956): the verdict its status shows came from a client with no play of that version
 * recorded, or null. They may have listened on another device (ADR 0033, point 10), so it says to check, never that they
 * didn't listen.
 */
export function unplayedLine(row: ReviewStatusRow | undefined): string | null {
  const { kind } = trackStatus(row);
  if (!row || (kind !== "approved" && kind !== "changes")) return null;
  const names = ((kind === "approved" ? row.live_approvals : row.requests) ?? []).filter((v) => v.unplayed).map((v) => v.name);
  if (names.length === 0) return null;
  const verdict = kind === "approved" ? "Approved" : "Asked for changes";
  return `${verdict}, but no play of v${row.current_version_number} is recorded. ${checkWith(names)}`;
}

/** The same under a verdict on the studio's approval record (#956). None once the approval is withdrawn. */
export function unplayedNote(r: RecordRow): string | null {
  return r.unplayed && !r.withdrawn_at ? `No play of v${r.version_number} was recorded before this. ${checkWith([r.display_name])}` : null;
}

/** Each track's rows, oldest first, keyed by track id. Rows for tracks not listed are dropped. */
export function groupRecord(rows: readonly RecordRow[], trackIds: readonly string[]): Map<string, RecordRow[]> {
  const out = new Map<string, RecordRow[]>(trackIds.map((id) => [id, []]));
  const sorted = [...rows].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.action_id.localeCompare(b.action_id));
  for (const r of sorted) out.get(r.track_id)?.push(r);
  return out;
}

/** "4c1e9a…07d2": a SHA-256 shortened for the screen (the full hash prints, and shows on hover). */
export function shortHash(h: string | null): string | null {
  if (!h) return null;
  return h.length > 12 ? `${h.slice(0, 6)}…${h.slice(-4)}` : h;
}

/** A record row's "what": "Approved" or "Changes requested". */
export const actionLabel = (a: Verdict) => (a === "approve" ? "Approved" : "Changes requested");

/** "Recorded by R.G. for J.M." for a recorded action, else null. */
export const recordedFor = (r: Pick<RecordRow, "recorder" | "display_name">) =>
  r.recorder ? `Recorded by ${r.recorder} for ${r.display_name}` : null;

/**
 * A track's summary in its record block header (mockup A): a tag (the project page's status) and the words after it.
 * Approved: "v3 by J.M." plus `approvedAt`, the counting approval's time (the caller formats it), and any open change
 * request on the same version ("approved wins", ADR 0020: the request still shows). Changes requested:
 * "on v2". In review: what the newest earlier verdict was, then "v3 not reviewed yet"; with no history, "Not reviewed yet".
 */
export type RecordSummary =
  | { kind: "approved"; version: number | null; by: string; guest: boolean; approvedAt: string | null; requestedBy: string[] }
  | { kind: "changes"; version: number | null }
  | { kind: "review"; earlier: { action: Verdict; version: number } | null; version: number | null }
  | { kind: "none" };

export function recordSummary(row: ReviewStatusRow | undefined, rows: readonly RecordRow[]): RecordSummary {
  const st = trackStatus(row);
  const version = row?.current_version_number ?? null;
  if (st.kind === "none") return { kind: "none" };
  if (st.kind === "approved") {
    const counting = rows.find(
      (r) =>
        r.action === "approve" &&
        !r.withdrawn_at &&
        r.version_number === version &&
        r.display_name === st.by &&
        (r.recorder ?? null) === st.recordedBy,
    );
    return {
      kind: "approved",
      version,
      by: st.by,
      guest: st.recordedBy === null,
      approvedAt: counting?.created_at ?? null,
      requestedBy: st.requestedBy,
    };
  }
  if (st.kind === "changes") return { kind: "changes", version };
  // In review: the newest live verdict on an older version, if any (an approval the cache still counts wins).
  const older = rows.filter((r) => r.version_number !== version && !(r.action === "approve" && r.withdrawn_at));
  const approved = st.approvedVersion;
  const last = older[older.length - 1];
  const earlier =
    approved !== null
      ? { action: "approve" as const, version: approved }
      : last
        ? { action: last.action, version: last.version_number }
        : null;
  return { kind: "review", earlier, version };
}

/**
 * The record's track blocks (#235): every track in project order that has a mix or a review, with its rows and summary.
 * `index` is the track's place among all the project's tracks (its number), so numbers match the project page.
 */
export function recordTracks(
  tracks: readonly { id: string; title: string; hasVersion: boolean }[],
  status: readonly ReviewStatusRow[],
  rows: readonly RecordRow[],
): { id: string; title: string; index: number; rows: RecordRow[]; summary: RecordSummary }[] {
  const byTrack = groupRecord(rows, tracks.map((t) => t.id));
  const statusOf = new Map(status.map((r) => [r.track_id, r]));
  return tracks.flatMap((t, index) => {
    const own = byTrack.get(t.id) ?? [];
    if (!t.hasVersion && own.length === 0) return [];
    return [{ id: t.id, title: t.title, index, rows: own, summary: recordSummary(statusOf.get(t.id), own) }];
  });
}

/** One review on the record's Reviews block (#466 B): its verdicts counted per track, and its note, once. */
export type RecordReview = {
  id: string;
  /** When it was sent: its first action's time. */
  at: string;
  name: string;
  /** Who recorded it for the client (#178), or null when the reviewer sent it. */
  recorder: string | null;
  approved: number;
  changes: number;
  note: string | null;
};

/**
 * The record's reviews (#466 B), newest first: each review once, from its rows (grouped by `submission_id`; a row
 * without one is a review of its own). Verdicts count tracks; a withdrawn approval still counts, as the record still
 * lists it. The note is the review's (every row of a review carries the same one, or none for a guest who didn't write it).
 */
export function recordReviews(rows: readonly RecordRow[]): RecordReview[] {
  const groups = new Map<string, RecordRow[]>();
  for (const r of rows) {
    const key = r.submission_id ?? `action:${r.action_id}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const out = [...groups.entries()].map(([id, rs]): RecordReview => {
    const sorted = [...rs].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.action_id.localeCompare(b.action_id));
    const first = sorted[0];
    const tracks = (action: Verdict) => new Set(rs.filter((r) => r.action === action).map((r) => r.track_id)).size;
    return {
      id,
      at: first.created_at,
      name: first.display_name,
      recorder: first.recorder,
      approved: tracks("approve"),
      changes: tracks("request_changes"),
      note: rs.find((r) => r.note)?.note ?? null,
    };
  });
  return out.sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
}

/** "4 tracks: 2 approved, 2 changes requested"; one track says only what it decided ("Approved"). */
export function reviewDecided(r: Pick<RecordReview, "approved" | "changes">): string {
  const n = r.approved + r.changes;
  if (n === 1) return r.approved ? "Approved" : "Changes requested";
  const parts = [r.approved && `${r.approved} approved`, r.changes && `${r.changes} changes requested`].filter(Boolean);
  return `${n} tracks: ${parts.join(", ")}`;
}

/**
 * The client's review in one line once files are released (#583, flow review #541): "You approved 4 tracks and asked
 * for changes on Coda", dated by their latest verdict. Only the caller's own verdicts on each track's current version;
 * a single names its track. Null when they have none (the line then invites a review instead).
 */
export function myReviewLine(
  tracks: readonly { id: string; title: string }[],
  rows: readonly ReviewStatusRow[],
): { text: string; at: string } | null {
  const byTrack = new Map(rows.map((r) => [r.track_id, r]));
  const mine = tracks.flatMap((t) => {
    const r = byTrack.get(t.id);
    return r?.my_verdict && r.my_verdict_at ? [{ title: t.title, verdict: r.my_verdict, at: r.my_verdict_at }] : [];
  });
  if (!mine.length) return null;
  const approved = mine.filter((m) => m.verdict === "approve");
  const changes = mine.filter((m) => m.verdict === "request_changes").map((m) => m.title);
  const single = tracks.length === 1;
  const parts = [
    approved.length > 0 && `approved ${single ? approved[0].title : `${approved.length} ${approved.length === 1 ? "track" : "tracks"}`}`,
    changes.length > 0 && `asked for changes on ${nameList(changes)}`,
  ].filter(Boolean);
  const at = mine.reduce((a, m) => (Date.parse(m.at) > Date.parse(a) ? m.at : a), mine[0].at);
  return { text: `You ${parts.join(" and ")}`, at };
}

export type ReviewMode = "status" | "reviewing" | "sent" | "waiting";

/**
 * What the client's review page shows (#624, review C3): "status" for anyone who can't review here (a studio member, or
 * a link with comments and reviews off, #639); "sent" once they have a review on record and aren't changing it, the
 * same after a reload; else "reviewing". A pick or a note in progress is always reviewing. "waiting" (#927): they have
 * reviewed before, a track has a new mix for them, and they haven't picked anything yet.
 */
export function reviewMode(p: {
  canReview: boolean;
  commentsOff: boolean;
  sentAt: string | null;
  dirty: boolean;
  changing: boolean;
  waiting: boolean;
}): ReviewMode {
  if (!p.canReview || p.commentsOff) return "status";
  if (p.waiting && !p.dirty && !p.changing) return "waiting";
  return p.sentAt && !p.dirty && !p.changing ? "sent" : "reviewing";
}

/**
 * Whether the studio's project page shows the review notes block (#290): once a review has a note. Reviews without
 * one say nothing the STATUS column doesn't, so no "Note from the latest review: No note" card (#584, finding 5 of #541).
 * Reviews past the shown ones (`total`) may have one, so they keep it.
 */
export function showsReviewNotes(reviews: readonly { note: string | null }[], total: number): boolean {
  return reviews.some((r) => !!r.note?.trim()) || total > reviews.length;
}
