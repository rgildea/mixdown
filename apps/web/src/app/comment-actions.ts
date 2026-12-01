"use server";

import { refresh } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { checkComment, COMMENT_COLUMNS, type CommentResult } from "@/lib/comment-rules";

// SPIKE #339 (prototype B, not for merge): POST /api/comments as a Server Action that refreshes the page. The page
// re-renders on the server in the same response, so every part (comment list, review sheet counts, change requests)
// reads fresh props and no window event is needed. The question it answers: does the player survive the re-render now
// that #72's stable audio element is in place?
export async function postComment(input: unknown): Promise<CommentResult> {
  const user = await getSessionUser();
  if (!user) return { ok: false, error: "Your session ended. Open the share link again." };
  const c = checkComment(input);
  if ("error" in c) return { ok: false, error: c.error };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("comments")
    .insert({ song_id: c.songId, version_id: c.versionId, at_ms: c.atMs, body: c.body, author_name: c.authorName })
    .select(COMMENT_COLUMNS)
    .single();
  if (error) {
    if (error.code === "42501" || error.code === "23503") {
      return { ok: false, error: "You can't comment on this mix any more. Ask the engineer for a new link." };
    }
    console.error("postComment:", error.code, error.message);
    return { ok: false, error: "Couldn't post your comment. Try again." };
  }
  if (!user.is_anonymous) {
    await supabase.from("profiles").upsert({ display_name: c.authorName }, { onConflict: "user_id", ignoreDuplicates: true });
  } else if (user.user_metadata?.display_name !== c.authorName) {
    await supabase.auth.updateUser({ data: { display_name: c.authorName } });
  }
  refresh();
  return { ok: true, comment: data };
}
