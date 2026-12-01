import type { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { isSameOriginJson } from "@/lib/same-origin";
import { checkComment, COMMENT_COLUMNS, type CommentResult } from "@/lib/comment-rules";

// POST /api/comments (ADR 0005, #46, #72). A Route Handler rather than a Server Action: the composer
// posts with fetch, so the page (and the playing <audio>) is never re-rendered. A Server Action that
// writes cookies (saving the display name, a token refresh) makes Next re-render the route, which
// re-signed the audio URL and reloaded the player.
//
// It's a public endpoint: it needs a session, and RLS decides whether that session may comment on the
// song (a studio member, or a client whose link is still active).

const json = (body: CommentResult, status = 200) => Response.json(body, { status });

export async function POST(request: NextRequest) {
  // Server Actions check the Origin for us; a Route Handler must do it itself (CSRF).
  if (!isSameOriginJson(request)) {
    return json({ ok: false, error: "Invalid request." }, 403);
  }

  const user = await getSessionUser();
  if (!user) return json({ ok: false, error: "Your session ended. Open the share link again." }, 401);
  let input: unknown;
  try {
    input = await request.json();
  } catch {
    return json({ ok: false, error: "Invalid comment." }, 400);
  }
  const c = checkComment(input);
  if ("error" in c) return json({ ok: false, error: c.error }, 400);

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("comments")
    .insert({ song_id: c.songId, version_id: c.versionId, at_ms: c.atMs, body: c.body, author_name: c.authorName })
    .select(COMMENT_COLUMNS)
    .single();
  if (error) {
    // 42501: RLS refused (no access, or the link was revoked). 23503: the version isn't this song's.
    if (error.code === "42501" || error.code === "23503") {
      // Comments off for the link (#230): the client can still read the project, so say so rather than "ended".
      const { data: song } = await supabase.from("songs").select("project_id").eq("id", c.songId).maybeSingle();
      const { data: link } = song
        ? await supabase.rpc("review_link_settings", { p_project_id: song.project_id }).maybeSingle()
        : { data: null };
      if (link?.clients_can_comment === false) {
        return json({ ok: false, error: "Comments are off for this link. To ask for changes, use the note in your review." }, 403);
      }
      return json({ ok: false, error: "You can't comment on this mix any more. Ask the engineer for a new link." }, 403);
    }
    console.error("POST /api/comments:", error.code, error.message);
    return json({ ok: false, error: "Couldn't post your comment. Try again." }, 500);
  }

  // Remember the name for next time (pre-filled in the composer). Best effort: the comment is saved.
  // Engineers keep it in their profile (ADR 0011): the first comment creates the profile, and after that
  // the composer posts the profile's name. `on conflict do nothing`, so an existing profile is left alone
  // without a failed insert on every comment (PR #98 review). Clients (anonymous) keep it in user metadata.
  if (!user.is_anonymous) {
    const { error: nameError } = await supabase
      .from("profiles")
      .upsert({ display_name: c.authorName }, { onConflict: "user_id", ignoreDuplicates: true });
    if (nameError) console.error("POST /api/comments: saving profile:", nameError.code, nameError.message);
  } else if (user.user_metadata?.display_name !== c.authorName) {
    const { error: nameError } = await supabase.auth.updateUser({ data: { display_name: c.authorName } });
    if (nameError) console.error("POST /api/comments: saving display name:", nameError.message);
  }
  return json({ ok: true, comment: data }, 201);
}
