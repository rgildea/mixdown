"use server";

import { refresh } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser, isEngineer } from "@/lib/auth";
import { checkComment, checkCommentChange, COMMENT_COLUMNS, isUuid, reviewerName, type CommentResult } from "@/lib/comment-rules";

// Posting, editing, resolving, reopening and deleting a comment (#46, ADR 0013), as Server Actions that save and call
// refresh() (ADR 0022, #394): the response carries the re-rendered page, so the list, the pins and every count on the
// page come from the database. The playing <audio> keeps playing through it (#393).
//
// Server Actions are public endpoints and their arguments are untrusted (anyone can call them). Each one checks the
// session and validates its input with the same `comment-rules.ts` checks; RLS (posting) and the comment's definer
// functions (the rest) decide who may, and these only turn their refusals into messages. Next checks the Origin.

const NOT_ALLOWED = "You can't change this comment any more. It may have been deleted, or your link was revoked.";

export type DeleteResult = { ok: true } | { ok: false; error: string };

/** Posts a comment on a version (ADR 0005). RLS decides whether this session may: a studio member, or an active link. */
export async function postComment(input: unknown): Promise<CommentResult> {
  const user = await getSessionUser();
  if (!user) return { ok: false, error: "Your session ended. Open the share link again." };
  const c = checkComment(input);
  if ("error" in c) return { ok: false, error: c.error };

  // A client's first name is theirs for good (#634): their comments and reviews never show two names.
  const savedName = user.user_metadata?.display_name;
  const engineer = await isEngineer();
  const authorName = engineer ? c.authorName : reviewerName(savedName, c.authorName);

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("comments")
    .insert({
      track_id: c.trackId,
      version_id: c.versionId,
      at_ms: c.atMs,
      end_ms: c.endMs,
      parent_id: c.parentId,
      body: c.body,
      author_name: authorName,
    })
    .select(COMMENT_COLUMNS)
    .single();
  if (error) {
    // 42501: RLS refused (no access, or the link was revoked). 23503: the version isn't this track's, or the comment
    // a reply answers is gone.
    if (error.code === "42501" || error.code === "23503") {
      // Comments and reviews off for the link (#230, #639): the client can still listen, so say so rather than "ended".
      const { data: track } = await supabase.from("tracks").select("project_id").eq("id", c.trackId).maybeSingle();
      const { data: link } = track
        ? await supabase.rpc("review_link_settings", { p_project_id: track.project_id }).maybeSingle()
        : { data: null };
      if (link?.clients_can_comment === false) {
        return { ok: false, error: "Comments and reviews are off for this link." };
      }
      return { ok: false, error: "You can't comment on this mix any more. Ask the engineer for a new link." };
    }
    // 23514: a reply to a deleted comment (comments_reply_to_top_level, #266), or a time past the version's end
    // (comments_within_version, ADR 0013); the app clamps, so only a hand-made call or a version whose duration
    // changed gets the second. checkComment caught every other check first.
    if (error.code === "23514") {
      return {
        ok: false,
        error: c.parentId ? "That comment was deleted, so it can't take replies." : "That time is past the end of the mix.",
      };
    }
    console.error("postComment:", error.code, error.message);
    return { ok: false, error: "Couldn't post your comment. Try again." };
  }

  // Remember the name (used from then on). Best effort: the comment is saved.
  // Engineers keep it in their profile (ADR 0011): the first comment creates the profile, and after that
  // the composer posts the profile's name. `on conflict do nothing`, so an existing profile is left alone
  // without a failed insert on every comment (PR #98 review). Clients keep their first one in user metadata.
  if (engineer) {
    const { error: nameError } = await supabase
      .from("profiles")
      .upsert({ display_name: c.authorName }, { onConflict: "user_id", ignoreDuplicates: true });
    if (nameError) console.error("postComment: saving profile:", nameError.code, nameError.message);
  } else if (savedName !== authorName) {
    const { error: nameError } = await supabase.auth.updateUser({ data: { display_name: authorName } });
    if (nameError) console.error("postComment: saving display name:", nameError.message);
  }
  refresh();
  return { ok: true, comment: data };
}

/** The comment an action is for: `{ commentId }`, plus the change for changeComment. */
function commentId(input: unknown): string | null {
  const id = typeof input === "object" && input !== null ? (input as Record<string, unknown>).commentId : null;
  return typeof id === "string" && isUuid(id) ? id : null;
}

/**
 * Edits, resolves or reopens a comment:
 * `{ commentId, action: "edit", body } | { commentId, action: "resolve" } | { commentId, action: "reopen" }`.
 */
export async function changeComment(input: unknown): Promise<CommentResult> {
  const id = commentId(input);
  if (!id) return { ok: false, error: "Invalid request." };
  if (!(await getSessionUser())) return { ok: false, error: "Your session ended. Open the link again." };
  const change = checkCommentChange(input);
  if ("error" in change) return { ok: false, error: change.error };

  const supabase = await createClient();
  const call =
    change.action === "edit"
      ? supabase.rpc("edit_comment", { comment_id: id, new_body: change.body })
      : supabase.rpc(change.action === "resolve" ? "resolve_comment" : "reopen_comment", { comment_id: id });
  const { data, error } = await call.select(COMMENT_COLUMNS).single();
  if (error) {
    // 42501: the function refused (not the author or the studio, no access, or no such comment).
    if (error.code === "42501") return { ok: false, error: NOT_ALLOWED };
    // 23514: the body check (checked above too, so only a race with a rule change gets here).
    if (error.code === "23514") return { ok: false, error: "Write a comment first." };
    console.error("changeComment:", error.code, error.message);
    return { ok: false, error: "Couldn't save the change. Try again." };
  }
  refresh();
  return { ok: true, comment: data };
}

/** Deletes a comment (`{ commentId }`): its author, or the studio (ADR 0013). */
export async function deleteComment(input: unknown): Promise<DeleteResult> {
  const id = commentId(input);
  if (!id) return { ok: false, error: "Invalid request." };
  if (!(await getSessionUser())) return { ok: false, error: "Your session ended. Open the link again." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_comment", { comment_id: id }).select("id").single();
  if (error) {
    if (error.code === "42501") return { ok: false, error: NOT_ALLOWED };
    console.error("deleteComment:", error.code, error.message);
    return { ok: false, error: "Couldn't delete the comment. Try again." };
  }
  refresh();
  return { ok: true };
}

export type ResolveAllResult = { ok: true; resolved: number } | { ok: false; error: string };

/** Resolve all (`{ versionId }`, #266 Q2): a studio member resolves every open comment on one version. */
export async function resolveAllComments(input: unknown): Promise<ResolveAllResult> {
  const versionId = typeof input === "object" && input !== null ? (input as Record<string, unknown>).versionId : null;
  if (typeof versionId !== "string" || !isUuid(versionId)) return { ok: false, error: "Invalid request." };
  if (!(await getSessionUser())) return { ok: false, error: "Your session ended. Sign in again." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("resolve_version_comments", { p_version_id: versionId });
  if (error) {
    if (error.code === "42501") return { ok: false, error: "Only the studio can resolve every comment." };
    console.error("resolveAllComments:", error.code, error.message);
    return { ok: false, error: "Couldn't resolve the comments. Try again." };
  }
  refresh();
  return { ok: true, resolved: data };
}
