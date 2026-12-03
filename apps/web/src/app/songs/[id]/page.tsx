import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentWorkspace } from "@/lib/workspace";
import { isUuid } from "@/lib/comment-rules";
import { trackHref } from "@/lib/project-rules";

// The old song page. Since #246 a track lives on its project page (one player, the track sheet, its comments): this
// keeps old links, bookmarks and emails working by selecting the track there, with `?v=N` and `?t=` kept. Scoped to the
// user's own workspace, as the page was: a song of another studio (even one shared with this user) is simply not
// found. Clients use their review link instead.
export default async function SongPage({ params, searchParams }: PageProps<"/songs/[id]">) {
  const { id } = await params;
  const { v, t } = await searchParams;
  if (!isUuid(id)) notFound();

  const workspace = await getCurrentWorkspace();
  const supabase = await createClient();
  const { data: song, error } = await supabase
    .from("tracks")
    .select("id, project_id")
    .eq("id", id)
    .eq("workspace_id", workspace.id)
    .maybeSingle();
  if (error) throw error;
  if (!song) notFound();

  const first = (p: string | string[] | undefined) => (Array.isArray(p) ? p[0] : p);
  redirect(trackHref(song.project_id, song.id, { v: first(v), t: first(t) }));
}
