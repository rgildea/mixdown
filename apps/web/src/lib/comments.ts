import "server-only";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { COMMENT_COLUMNS, type Commenter, type CommentRow } from "@/lib/comment-rules";
import { getProfileName } from "@/lib/profile";

/**
 * Every version's comments for a song, by version id (#87): one query, so switching versions needs no
 * round trip. RLS decides what the current user sees (members and active grantees), as for the song.
 */
export async function getSongComments(songId: string): Promise<Record<string, CommentRow[]>> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("comments")
    .select(`version_id, ${COMMENT_COLUMNS}`)
    .eq("song_id", songId)
    .order("at_ms", { ascending: true, nullsFirst: true })
    .order("created_at", { ascending: true });
  if (error) throw error;
  const byVersion: Record<string, CommentRow[]> = {};
  for (const { version_id, ...c } of data) (byVersion[version_id] ??= []).push(c);
  return byVersion;
}

export async function getCommenter(user: User | null): Promise<Commenter> {
  if (user && !user.is_anonymous) return { id: user.id, name: await getProfileName(user.id), kind: "engineer" };
  const name = user?.user_metadata?.display_name;
  return { id: user?.id ?? null, name: typeof name === "string" ? name : "", kind: "client" };
}
