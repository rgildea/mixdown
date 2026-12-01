// Comment rules shared by the browser (the composer) and the server (POST /api/comments). Issue #46.
// The database enforces the same bounds with CHECK constraints.

import { MAX_DURATION_MS } from "./waveform-rules";

export const MAX_BODY = 2000;
export const MAX_NAME = 80;

/** The columns of a CommentRow, for every comments select (the list and the row POST returns). */
export const COMMENT_COLUMNS =
  "id, at_ms, body, author_name, author_user_id, author_is_studio, created_at, edited_at, resolved_at, resolved_by_name";

export type CommentRow = {
  id: string;
  at_ms: number | null;
  body: string;
  author_name: string;
  /** Set by the database, never from the name: the author is in the song's studio (ADR 0011, #69). */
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
};

/** Who the composer posts as. Never an email. */
export type Commenter = {
  /** The signed-in user's id (null without a session): their own comments get Edit (ADR 0013). */
  id: string | null;
  /** The pre-filled name ("" if they've never given one). */
  name: string;
  /** Engineers post under their profile name (ADR 0011); clients under the name from their last comment. */
  kind: "engineer" | "client";
};

/** What POST /api/comments answers: the saved row, or a message to show the commenter. */
export type CommentResult = { ok: true; comment: CommentRow } | { ok: false; error: string };

export type NewComment = { songId: string; versionId: string; atMs: number | null; body: string; authorName: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The comment text, trimmed, or the message to show. Posting and editing share it; the database checks the same. */
export function checkBody(body: unknown): { body: string } | { error: string } {
  const text = typeof body === "string" ? body.trim() : "";
  if (text.length < 1) return { error: "Write a comment first." };
  if (text.length > MAX_BODY) return { error: `Keep comments under ${MAX_BODY.toLocaleString("en-US")} characters.` };
  return { body: text };
}

/** Validates untrusted input (the POST /api/comments body). Returns a trimmed copy, or an error message. */
export function checkComment(input: unknown): NewComment | { error: string } {
  if (typeof input !== "object" || input === null) return { error: "Invalid comment." };
  const { songId, versionId, atMs, body, authorName } = input as Record<string, unknown>;
  if (typeof songId !== "string" || !UUID.test(songId) || typeof versionId !== "string" || !UUID.test(versionId)) {
    return { error: "Invalid comment." };
  }
  if (atMs !== null && (!Number.isSafeInteger(atMs) || (atMs as number) < 0 || (atMs as number) > MAX_DURATION_MS)) {
    return { error: "Invalid timestamp." };
  }
  const text = checkBody(body);
  if ("error" in text) return text;
  const name = typeof authorName === "string" ? authorName.trim() : "";
  if (name.length < 1) return { error: "Add your name so the engineer knows who's commenting." };
  if (name.length > MAX_NAME) return { error: `Keep your name under ${MAX_NAME} characters.` };
  return { songId, versionId, atMs: atMs as number | null, body: text.body, authorName: name };
}

/** What PATCH /api/comments/:id may do (ADR 0013). */
export type CommentChange = { action: "edit"; body: string } | { action: "resolve" } | { action: "reopen" };

/** Validates untrusted input (the PATCH /api/comments/:id body). */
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
 * Which actions to show on a comment (ADR 0013; mockup A, #121/#122/#115). The database functions are the
 * boundary; this only hides links that would fail or make no sense. The author edits (not once resolved, as in the
 * mockup), and the author or the studio (`moderator`) deletes. Never on someone else's comment for a client.
 *
 * Resolve (#249, Ryan's rule): the studio resolves any comment on any version. A client resolves their own comment
 * only on a version other than the current one, where it means "fixed in a later version"; on the current version
 * nobody has had a chance to act on it yet. Reopen (`resolve` on a resolved comment) stays wherever the author or the
 * studio may resolve. Display only: the database still lets the author resolve anywhere (ADR 0013).
 *
 * Comments off (#230, `closed`): a client's comments are read only, so a client gets nothing; the studio is unaffected.
 */
export function commentActions(
  c: Pick<CommentRow, "author_user_id" | "resolved_at">,
  viewer: { id: string | null; moderator: boolean; closed?: boolean },
  onCurrentVersion: boolean,
): { edit: boolean; resolve: boolean; delete: boolean } {
  if (viewer.closed && !viewer.moderator) return { edit: false, resolve: false, delete: false };
  const mine = viewer.id !== null && c.author_user_id === viewer.id;
  const may = mine || viewer.moderator;
  const resolved = c.resolved_at !== null;
  return {
    edit: mine && !resolved,
    resolve: viewer.moderator || (mine && (resolved || !onCurrentVersion)),
    delete: may,
  };
}

/** A position in the mix: 1:23, 1:02:09. Floors, so a comment made at 1:23.9 reads 1:23 (where it is). */
export function formatTimecode(ms: number): string {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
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
