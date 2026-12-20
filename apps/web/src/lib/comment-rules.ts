// Comment rules shared by the browser (the composer) and the server (the postComment Server Action). Issue #46.
// The database enforces the same bounds with CHECK constraints.

import { MAX_DURATION_MS } from "./waveform-rules";

export const MAX_BODY = 2000;
export const MAX_NAME = 80;

/** The columns of a CommentRow, for every comments select (the list and the row postComment returns). */
export const COMMENT_COLUMNS =
  "id, parent_id, at_ms, end_ms, body, author_name, author_user_id, author_is_studio, created_at, edited_at, resolved_at, resolved_by_name, deleted_at";

export type CommentRow = {
  id: string;
  /** The top-level comment a reply answers (#266, ADR 0013); null for a top-level comment. One level deep. */
  parent_id: string | null;
  at_ms: number | null;
  /** Where a range comment ends (#139, ADR 0013); null for a point or whole-mix comment. Fixed once posted. */
  end_ms: number | null;
  /** Null only once deleted (`deleted_at`): a top-level comment with replies stays as "Comment deleted" (#266). */
  body: string | null;
  author_name: string;
  /** Set by the database, never from the name: the author is in the track's studio (ADR 0011, #69). */
  author_is_studio: boolean;
  /** Who wrote it: decides who sees Edit (ADR 0013). Null once the author's account is deleted. */
  author_user_id: string | null;
  created_at: string;
  /** Set by the database when the author changes the text (#121). */
  edited_at: string | null;
  /** Set by the database when resolved (#115); null while open. */
  resolved_at: string | null;
  /** The resolver's display name at the time ("Resolved by R.G."). */
  resolved_by_name: string | null;
  /** Set when a top-level comment with replies was deleted: it shows as "Comment deleted", with its replies (#266). */
  deleted_at: string | null;
};

/** Who the composer posts as. Never an email. */
export type Commenter = {
  /** The signed-in user's id (null without a session): their own comments get Edit (ADR 0013). */
  id: string | null;
  /** The pre-filled name ("" if they've never given one). */
  name: string;
  /** Engineers post under their profile name (ADR 0011); clients under the first name they gave (#634). */
  kind: "engineer" | "client";
};

/** What postComment and changeComment answer: the saved row, or a message to show the commenter. */
export type CommentResult = { ok: true; comment: CommentRow } | { ok: false; error: string };

export type NewComment = {
  trackId: string;
  versionId: string;
  atMs: number | null;
  /** A range's end (#139): null for a point or whole-mix comment. */
  endMs: number | null;
  /** The top-level comment this replies to (#266); null for a new comment. A reply has no time. */
  parentId: string | null;
  body: string;
  authorName: string;
};

/**
 * The name a client's comment or review goes out under (#634): one name per reviewer, set once. The name they gave
 * first (saved in their session's metadata) wins over whatever is sent, so their comments and reviews never differ.
 */
export function reviewerName(saved: unknown, sent: string): string {
  // The saved name is user metadata, which its user can rewrite through the Auth API: only a valid name counts.
  const name = typeof saved === "string" ? saved.trim() : "";
  return name.length >= 1 && name.length <= MAX_NAME ? name : sent;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The comment text, trimmed, or the message to show. Posting and editing share it; the database checks the same. */
export function checkBody(body: unknown): { body: string } | { error: string } {
  const text = typeof body === "string" ? body.trim() : "";
  if (text.length < 1) return { error: "Write a comment first." };
  if (text.length > MAX_BODY) return { error: `Keep comments under ${MAX_BODY.toLocaleString("en-US")} characters.` };
  return { body: text };
}

/** Validates untrusted input (postComment's argument). Returns a trimmed copy, or an error message. */
export function checkComment(input: unknown): NewComment | { error: string } {
  if (typeof input !== "object" || input === null) return { error: "Invalid comment." };
  const { trackId, versionId, atMs, endMs: end, parentId: parent, body, authorName } = input as Record<string, unknown>;
  // Optional: a caller that sends no end posts a point, as before #139; no parent, a top-level comment (#266).
  const endMs = end === undefined ? null : end;
  const parentId = parent === undefined ? null : parent;
  if (typeof trackId !== "string" || !UUID.test(trackId) || typeof versionId !== "string" || !UUID.test(versionId)) {
    return { error: "Invalid comment." };
  }
  // A reply sits under its parent's pin and has no time of its own (ADR 0013 replies, point 3).
  if (parentId !== null && (typeof parentId !== "string" || !UUID.test(parentId) || atMs !== null || endMs !== null)) {
    return { error: "Invalid reply." };
  }
  if (atMs !== null && (!Number.isSafeInteger(atMs) || (atMs as number) < 0 || (atMs as number) > MAX_DURATION_MS)) {
    return { error: "Invalid timestamp." };
  }
  if (endMs !== null && (!Number.isSafeInteger(endMs) || atMs === null || !isRange(atMs as number, endMs as number))) {
    return { error: "Invalid range." };
  }
  const text = checkBody(body);
  if ("error" in text) return text;
  const name = typeof authorName === "string" ? authorName.trim() : "";
  if (name.length < 1) return { error: "Add your name so the engineer knows who's commenting." };
  if (name.length > MAX_NAME) return { error: `Keep your name under ${MAX_NAME} characters.` };
  return {
    trackId,
    versionId,
    atMs: atMs as number | null,
    endMs: endMs as number | null,
    parentId: parentId as string | null,
    body: text.body,
    authorName: name,
  };
}

/** What changeComment may do (ADR 0013). */
export type CommentChange = { action: "edit"; body: string } | { action: "resolve" } | { action: "reopen" };

/** Validates untrusted input (changeComment's argument). */
export function checkCommentChange(input: unknown): CommentChange | { error: string } {
  if (typeof input !== "object" || input === null) return { error: "Invalid request." };
  const { action, body } = input as Record<string, unknown>;
  if (action === "resolve" || action === "reopen") return { action };
  if (action !== "edit") return { error: "Invalid request." };
  const text = checkBody(body);
  return "error" in text ? text : { action, body: text.body };
}

export function isUuid(s: string): boolean {
  return UUID.test(s);
}

/**
 * Which actions to show on a comment (ADR 0013; mockup A, #121/#122/#115; replies #266). The database functions are
 * the boundary; this only hides links that would fail or make no sense. Never on someone else's comment for a client.
 *
 * A top-level comment: anyone who may comment replies; the author edits (not once resolved, as in the mockup); the
 * author or the studio (`moderator`) deletes. Resolve (#249, Ryan's rule): the studio resolves any comment on any
 * version. A client resolves their own comment on a version other than the current one ("fixed in a later version"),
 * or once the studio has replied to it (`studioReplied`, #266: "listened, happy with the answer"); otherwise nobody has
 * acted on it yet. Reopen (`resolve` on a resolved comment) stays wherever the author or the studio may resolve.
 * Display only: the database still lets the author resolve anywhere (ADR 0013).
 *
 * A reply (#266): its author edits and deletes it, nobody else (Q1); no Reply, Resolve or pin. A deleted comment kept
 * for its replies: nothing.
 *
 * Comments off (#230, `closed`): a client's comments are read only, so a client gets nothing; the studio is unaffected.
 */
export function commentActions(
  c: Pick<CommentRow, "author_user_id" | "resolved_at" | "parent_id" | "deleted_at">,
  viewer: { id: string | null; moderator: boolean; closed?: boolean },
  onCurrentVersion: boolean,
  studioReplied = false,
): { reply: boolean; edit: boolean; resolve: boolean; delete: boolean } {
  const none = { reply: false, edit: false, resolve: false, delete: false };
  if ((viewer.closed && !viewer.moderator) || c.deleted_at !== null) return none;
  const mine = viewer.id !== null && c.author_user_id === viewer.id;
  if (c.parent_id !== null) return { ...none, edit: mine, delete: mine };
  const resolved = c.resolved_at !== null;
  return {
    reply: true,
    edit: mine && !resolved,
    resolve: viewer.moderator || (mine && (resolved || !onCurrentVersion || studioReplied)),
    delete: mine || viewer.moderator,
  };
}

/** A top-level comment (#266): what the lists, the counts and the pins are made of. Replies sit under one. */
export const isTopLevel = (c: Pick<CommentRow, "parent_id">) => c.parent_id === null;

/** Each top-level comment's replies, oldest first, by its id (#266). */
export function repliesByParent(comments: readonly CommentRow[]): Map<string, CommentRow[]> {
  const by = new Map<string, CommentRow[]>();
  for (const c of comments) if (c.parent_id !== null) (by.get(c.parent_id) ?? by.set(c.parent_id, []).get(c.parent_id)!).push(c);
  for (const rs of by.values()) rs.sort((a, b) => a.created_at.localeCompare(b.created_at));
  return by;
}

/** A reply posted after its thread was resolved (#266): shown as New, since it doesn't reopen the thread. */
export function isNewReply(reply: Pick<CommentRow, "created_at">, parent: Pick<CommentRow, "resolved_at">): boolean {
  return parent.resolved_at !== null && reply.created_at > parent.resolved_at;
}

/** What a client is invited to do once the studio has answered their comment (#266, "author confirms"). */
export const RESOLVE_INVITE = "Happy with the answer? Mark it resolved.";

/** A position in the mix: 1:23, 1:02:09. Floors, so a comment made at 1:23.9 reads 1:23 (where it is). */
export function formatTimecode(ms: number): string {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

/** A range's end is at least this long after its start (ADR 0013 Q1): timecodes show whole seconds. */
export const MIN_RANGE_MS = 1000;

/** Whether start and end make a valid range (ADR 0013): at least 1 s long, within 24 h. The database checks the same. */
export function isRange(atMs: number, endMs: number): boolean {
  return atMs >= 0 && endMs >= atMs + MIN_RANGE_MS && endMs <= MAX_DURATION_MS;
}

/**
 * A time the app posts, clamped to the version's stored duration (ADR 0013 point 3): never `<audio>`'s own duration,
 * which can run a few ms past it, so the database never refuses it. Whole ms, never below 0; no duration, no clamp.
 */
export function clampToDuration(ms: number, durationMs: number | null): number {
  const t = Math.max(0, Math.floor(ms));
  return durationMs === null ? t : Math.min(t, durationMs);
}

/** A comment's times: a start (null = the whole mix) and an end (null = a point). */
export type CommentTimes = { atMs: number | null; endMs: number | null };

/**
 * The times a draft posts (ADR 0013 points 2 and 3): each clamped to the stored duration first, then a range under
 * 1 s becomes a point at its start. So a drag over the last second that ends past the duration is a point.
 */
export function postedTimes(atMs: number | null, endMs: number | null, durationMs: number | null): CommentTimes {
  if (atMs === null) return { atMs: null, endMs: null };
  const at = clampToDuration(atMs, durationMs);
  const end = endMs === null ? null : clampToDuration(endMs, durationMs);
  return { atMs: at, endMs: end !== null && isRange(at, end) ? end : null };
}

/**
 * A drag on the waveform to a range or a point (#139 design): either way (the earlier time is the start), clamped to
 * the duration, and under 1 s a point at its start.
 */
export function rangeFromDrag(aMs: number, bMs: number, durationMs: number | null): { atMs: number; endMs: number | null } {
  const { atMs, endMs } = postedTimes(Math.min(aMs, bMs), Math.max(aMs, bMs), durationMs);
  return { atMs: atMs as number, endMs };
}

/**
 * Whether "+ End at {playhead}" can take the playhead as a draft's end (#139 design): only on a point draft, on a
 * version with a stored duration, and with the playhead (clamped to it) at least 1 s past the start.
 */
export function canEndAt(atMs: number | null, playheadMs: number, durationMs: number | null): boolean {
  if (atMs === null || durationMs === null) return false;
  return isRange(atMs, clampToDuration(playheadMs, durationMs));
}

/** A comment's time as the screens and emails show it: `0:42–0:58` for a range, `0:42` for a point. */
export function formatCommentTime(atMs: number, endMs: number | null): string {
  return endMs === null ? formatTimecode(atMs) : `${formatTimecode(atMs)}–${formatTimecode(endMs)}`;
}

/** What the composer's status line says once a comment is posted (#688): screen readers hear where it went. */
export function postedNotice(atMs: number | null, endMs: number | null): string {
  if (atMs === null) return "Comment posted on the whole mix";
  const at = `Comment posted at ${formatTimecode(atMs)}`;
  return endMs === null ? at : `${at} to ${formatTimecode(endMs)}`;
}

/** The line under the composer once a comment is posted (#624, finding 2 of #539): "Posted at 0:42–0:58." */
export function postedLine(atMs: number | null, endMs: number | null): string {
  return atMs === null ? "Posted on the whole mix." : `Posted at ${formatCommentTime(atMs, endMs)}.`;
}

/** Timeline order: whole-mix comments first, then by time, then oldest first. */
export function byTimeline(a: CommentRow, b: CommentRow): number {
  if (a.at_ms !== b.at_ms) {
    if (a.at_ms === null) return -1;
    if (b.at_ms === null) return 1;
    return a.at_ms - b.at_ms;
  }
  return a.created_at.localeCompare(b.created_at);
}

/**
 * The comment list's three views (#102, mockup A): the version in the player (today's list), every version grouped by
 * version, and every unresolved comment on any version (the to-do list before the next upload or approving).
 */
export type CommentView = "version" | "all" | "open";

/** A version as the views need it: its id, number and the picker's order (#248). */
export type ViewVersion = { id: string; version_number: number; position: number };

/** The picker's order (#142, #248), as `pickerOrder` in version-rules (which imports this module, so not from there). */
function newestFirst<V extends ViewVersion>(versions: readonly V[]): V[] {
  return versions.toSorted((a, b) => b.position - a.position || b.version_number - a.version_number);
}

/** A thread still to act on: top-level, not deleted, unresolved (#266: replies and deleted placeholders don't count). */
const isOpen = (c: CommentRow) => c.parent_id === null && c.deleted_at === null && c.resolved_at === null;
/** A comment the counts count: a top-level one that isn't a deleted placeholder (#266). */
const counted = (c: CommentRow) => c.parent_id === null && c.deleted_at === null;

/**
 * The switch's counts: every comment on the version in the player, every comment on the track, the unresolved ones.
 * Only `versions`' comments, as the lists show. Threads, not replies or deleted placeholders (#266).
 */
export function commentViewCounts(
  byVersion: Readonly<Record<string, readonly CommentRow[]>>,
  versions: readonly ViewVersion[],
  versionId: string,
): Record<CommentView, number> {
  const all = versions.flatMap((v) => byVersion[v.id] ?? []).filter(counted);
  const listed = versions.some((v) => v.id === versionId);
  const here = listed ? (byVersion[versionId] ?? []).filter(counted).length : 0;
  return { version: here, all: all.length, open: all.filter(isOpen).length };
}

/**
 * Whether the Comments card shows its This version / All versions / Open switch (#700, S15): only once the views can
 * differ, that is, the track has a second version or a resolved comment. Otherwise all three list the same comments.
 */
export function showsCommentViews(byVersion: Readonly<Record<string, readonly CommentRow[]>>, versions: readonly ViewVersion[]): boolean {
  const all = versions.flatMap((v) => byVersion[v.id] ?? []).filter(counted);
  return all.length > 0 && (versions.length > 1 || !all.every(isOpen));
}

/**
 * All versions: one group per version that has a comment to show, in the picker's order (newest first), each in
 * timeline order. `showResolved` off drops resolved comments, and a group left empty. Comments on a version not in
 * `versions` (deleted meanwhile) are left out.
 */
export function commentGroups<V extends ViewVersion>(
  byVersion: Readonly<Record<string, readonly CommentRow[]>>,
  versions: readonly V[],
  showResolved: boolean,
): { version: V; comments: CommentRow[] }[] {
  return newestFirst(versions).flatMap((version) => {
    const comments = (byVersion[version.id] ?? [])
      .filter((c) => isTopLevel(c) && (showResolved || c.resolved_at === null))
      .toSorted(byTimeline);
    return comments.length ? [{ version, comments }] : [];
  });
}

/**
 * Open: every unresolved comment, newest version first, then in timeline order, each with its version. `keep` holds
 * comments resolved from this view a moment ago, which stay (with Undo) until they fade out.
 */
export function openComments<V extends ViewVersion>(
  byVersion: Readonly<Record<string, readonly CommentRow[]>>,
  versions: readonly V[],
  keep: ReadonlySet<string> = new Set(),
): { version: V; comment: CommentRow }[] {
  return commentGroups(byVersion, versions, true).flatMap(({ version, comments }) =>
    comments.filter((c) => isOpen(c) || keep.has(c.id)).map((comment) => ({ version, comment })),
  );
}

/**
 * This version empty while other versions have comments (mockup 102-empty): "See 5 on earlier versions" ("other"
 * when any of them is on a later version than the one in the player; "See 1 on an earlier version" for one). Null when there's nothing elsewhere.
 */
export function elsewhereNote<V extends ViewVersion>(
  byVersion: Readonly<Record<string, readonly CommentRow[]>>,
  versions: readonly V[],
  versionId: string,
): string | null {
  const here = versions.find((v) => v.id === versionId);
  const count = (id: string) => (byVersion[id] ?? []).filter(counted).length;
  const others = versions.filter((v) => v.id !== versionId && count(v.id) > 0);
  const n = others.reduce((sum, v) => sum + count(v.id), 0);
  if (!here || n === 0) return null;
  const earlier = others.every((v) => v.version_number < here.version_number);
  if (n === 1) return `See 1 on ${earlier ? "an earlier" : "another"} version`;
  return `See ${n} on ${earlier ? "earlier" : "other"} versions`;
}

/** The "N comments" a version shows (#471): its threads, resolved ones included, no replies or deleted placeholders (#266). */
export function threadCount(comments: readonly CommentRow[]): number {
  return comments.filter(counted).length;
}

/** How many threads Resolve all would resolve on a version (#266 Q2): its open top-level comments. */
export function openThreadCount(comments: readonly CommentRow[]): number {
  return comments.filter(isOpen).length;
}

/** The pin's label for a comment: its author and the start of its text, or "Comment deleted" (#266). */
export function pinLabel(c: Pick<CommentRow, "author_name" | "body">): string {
  return c.body === null ? "Comment deleted" : `${c.author_name}: ${c.body.slice(0, 80)}`;
}
