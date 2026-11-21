import "server-only";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { COMMENT_COLUMNS, type Commenter, type CommentRow } from "@/lib/comment-rules";
import { getProfileName } from "@/lib/profile";

/** A mix version's comments, as RLS lets the current user see them (members and active grantees). */
export async function getComments(versionId: string): Promise<CommentRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("comments")
    .select(COMMENT_COLUMNS)
    .eq("version_id", versionId)
    .order("at_ms", { ascending: true, nullsFirst: true })
    .order("created_at", { ascending: true });
  if (error) throw error;
  return data;
}

export async function getCommenter(user: User | null): Promise<Commenter> {
  if (user && !user.is_anonymous) return { name: await getProfileName(user.id), kind: "engineer" };
  const name = user?.user_metadata?.display_name;
  return { name: typeof name === "string" ? name : "", kind: "client" };
}
