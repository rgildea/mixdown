import "server-only";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { COMMENT_COLUMNS, type Commenter, type CommentRow } from "@/lib/comment-rules";
import { getProfileName } from "@/lib/profile";

/** Rows per request: PostgREST cuts every response at `max_rows` (1000, supabase/config.toml and hosted). */
const PAGE = 1000;

/**
 * Every version's comments for a song, by version id (#87), so switching versions needs no round trip. Read in pages
 * of `PAGE`, so a song with more comments than PostgREST's row limit isn't silently cut short: the player's counts
 * (OPEN CMTS, the reviewer's own comments, #292) come from this list. RLS decides what the current user sees (members
 * and active grantees), as for the song.
 */
export async function getSongComments(songId: string): Promise<Record<string, CommentRow[]>> {
  const supabase = await createClient();
  const byVersion: Record<string, CommentRow[]> = {};
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("comments")
      .select(`version_id, ${COMMENT_COLUMNS}`)
      .eq("song_id", songId)
      .order("at_ms", { ascending: true, nullsFirst: true })
      .order("created_at", { ascending: true })
      // A unique last key, so pages never overlap or skip a row that ties on time.
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    for (const { version_id, ...c } of data) (byVersion[version_id] ??= []).push(c);
    if (data.length < PAGE) return byVersion;
  }
}

export async function getCommenter(user: User | null): Promise<Commenter> {
  if (user && !user.is_anonymous) return { id: user.id, name: await getProfileName(user.id), kind: "engineer" };
  const name = user?.user_metadata?.display_name;
  return { id: user?.id ?? null, name: typeof name === "string" ? name : "", kind: "client" };
}

/**
 * Comments on each track's current version (#292), counted by the database so no row limit (PostgREST max_rows) can
 * cut them short: the open ones (unresolved, by anyone: the studio's fix list) and `userId`'s own, which a Request
 * changes can point to. By song id; a track with none is left out. RLS decides what is counted, as for the song.
 */
export async function getCurrentVersionCommentCounts(
  currentVersionIds: string[],
  userId: string | null,
): Promise<{ open: Record<string, number>; mine: Record<string, number> }> {
  const open: Record<string, number> = {};
  const mine: Record<string, number> = {};
  if (!currentVersionIds.length) return { open, mine };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("mix_versions")
    .select(
      "song_id, open:comments!comments_song_id_version_id_fkey (count), mine:comments!comments_song_id_version_id_fkey (count)",
    )
    .in("id", currentVersionIds)
    .is("open.resolved_at", null)
    // No user: match nobody (the nil uuid is never an author).
    .eq("mine.author_user_id", userId ?? "00000000-0000-0000-0000-000000000000");
  if (error) throw error;
  for (const v of data) {
    const o = v.open[0]?.count ?? 0;
    const m = v.mine[0]?.count ?? 0;
    if (o) open[v.song_id] = o;
    if (m) mine[v.song_id] = m;
  }
  return { open, mine };
}
