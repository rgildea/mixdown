import "server-only";
import type { User } from "@supabase/supabase-js";
import { isEngineer } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { COMMENT_COLUMNS, type Commenter, type CommentRow } from "@/lib/comment-rules";
import { assignAvatars, type Avatar } from "@/lib/avatar-rules";
import type { MyComment } from "@/lib/new-mix-rules";
import { getProfileName } from "@/lib/profile";

/** Rows asked for per request. PostgREST cuts every response at `max_rows` (1000 locally and on hosted), maybe fewer. */
const PAGE = 1000;

/** Every row of a comments select, a page at a time: until it has the first page's exact count. */
async function readAll<T>(
  page: (from: number, to: number, count: { count: "exact" } | undefined) => PromiseLike<{ data: T[] | null; error: unknown; count: number | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  let total: number | null = null;
  for (let from = 0; total === null || from < total; ) {
    const { data, error, count } = await page(from, from + PAGE - 1, from === 0 ? { count: "exact" } : undefined);
    if (error) throw error;
    total ??= count ?? 0;
    if (!data?.length) break; // fewer rows than counted: some were deleted meanwhile
    from += data.length;
    rows.push(...data);
  }
  return rows;
}

/**
 * Every version's comments for a track, by version id (#87), so switching versions needs no round trip. Read in pages,
 * so a track with more comments than PostgREST's row limit isn't silently cut short: the player's counts (OPEN CMTS, the
 * reviewer's own comments, #292) come from this list. It reads until it has the first page's exact count, so a row
 * limit below `PAGE` can't end it early, and drops repeats by id, which a comment posted between two pages causes.
 * RLS decides what the current user sees (members and active grantees), as for the track.
 */
export async function getTrackComments(trackId: string): Promise<Record<string, CommentRow[]>> {
  const supabase = await createClient();
  const rows = await readAll((from, to, count) =>
    supabase
      .from("comments")
      .select(`version_id, ${COMMENT_COLUMNS}`, count)
      .eq("track_id", trackId)
      .order("at_ms", { ascending: true, nullsFirst: true })
      .order("created_at", { ascending: true })
      // A unique last key, so the order is stable from page to page.
      .order("id", { ascending: true })
      .range(from, to),
  );
  const byVersion: Record<string, CommentRow[]> = {};
  const seen = new Set<string>();
  for (const { version_id, ...c } of rows) {
    if (seen.has(c.id)) continue;
    seen.add(c.id);
    (byVersion[version_id] ??= []).push(c);
  }
  return byVersion;
}

/**
 * Every commenter's avatar in a project (#741), from all its tracks' comments, oldest first, so a person has the same one
 * on each track. RLS lets the studio and a client read the same comments, so both see the same avatars. Read in pages, as
 * `getTrackComments` is.
 */
export async function getProjectAvatars(trackIds: readonly string[]): Promise<Record<string, Avatar>> {
  const supabase = await createClient();
  const authors = await readAll((from, to, count) =>
    supabase
      .from("comments")
      .select("author_user_id, author_name", count)
      .in("track_id", trackIds)
      .is("deleted_at", null)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to),
  );
  return assignAvatars(authors);
}

/**
 * The client's own comments and replies on a project's tracks, each with the studio's replies in its thread (#927): which
 * tracks they commented on an earlier version of, and what the studio answered. Never as a studio member. Two reads, as
 * PostgREST can't join comments to their replies (the key to the parent has three columns).
 */
export async function getMyComments(projectId: string, userId: string): Promise<MyComment[]> {
  const supabase = await createClient();
  const [mine, replies] = await Promise.all([
    readAll((from, to, count) =>
      supabase
        .from("comments")
        .select(
          "id, track_id, parent_id, resolved_at, tracks!inner (project_id), versions!comments_track_id_version_id_fkey (version_number)",
          count,
        )
        .eq("tracks.project_id", projectId)
        .eq("author_user_id", userId)
        .eq("author_is_studio", false)
        .is("deleted_at", null)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    ),
    readAll((from, to, count) =>
      supabase
        .from("comments")
        .select("parent_id, author_name, created_at, tracks!inner (project_id)", count)
        .eq("tracks.project_id", projectId)
        .eq("author_is_studio", true)
        .not("parent_id", "is", null)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    ),
  ]);
  return mine.map(({ id, track_id, parent_id, resolved_at, versions }) => ({
    id,
    track_id,
    parent_id,
    resolved_at,
    version_number: versions.version_number,
    studioReplies: replies.filter((r) => r.parent_id === id).map(({ author_name, created_at }) => ({ author_name, created_at })),
  }));
}

/** The name a client gave with their first comment or review (#634), or "" before that. */
export function displayName(user: User): string {
  const name = user.user_metadata.display_name;
  return typeof name === "string" ? name : "";
}

export async function getCommenter(user: User | null): Promise<Commenter> {
  if (user && (await isEngineer())) return { id: user.id, name: await getProfileName(user.id), kind: "engineer" };
  return { id: user?.id ?? null, name: user ? displayName(user) : "", kind: "client" };
}

/**
 * Comments on each track's current version (#292), counted by the database so no row limit (PostgREST max_rows) can
 * cut them short: the open ones (unresolved, by anyone: the studio's fix list), the resolved ones (how far the fix list
 * has come, #773), both counting threads only (#266), and `userId`'s own, replies included, which a Request changes
 * can point to. By track id; a track with none is left out. RLS decides what is counted, as for the track.
 */
export async function getCurrentVersionCommentCounts(
  currentVersionIds: string[],
  userId: string | null,
): Promise<{ open: Record<string, number>; resolved: Record<string, number>; mine: Record<string, number> }> {
  const open: Record<string, number> = {};
  const resolved: Record<string, number> = {};
  const mine: Record<string, number> = {};
  if (!currentVersionIds.length) return { open, resolved, mine };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("versions")
    .select(
      "track_id, open:comments!comments_track_id_version_id_fkey (count), resolved:comments!comments_track_id_version_id_fkey (count), mine:comments!comments_track_id_version_id_fkey (count)",
    )
    .in("id", currentVersionIds)
    // Threads (#266): top-level comments, not replies; open ones not deleted placeholders either.
    .is("open.resolved_at", null)
    .is("open.parent_id", null)
    .is("open.deleted_at", null)
    .not("resolved.resolved_at", "is", null)
    .is("resolved.parent_id", null)
    .is("resolved.deleted_at", null)
    // No user: match nobody (the nil uuid is never an author).
    .eq("mine.author_user_id", userId ?? "00000000-0000-0000-0000-000000000000");
  if (error) throw error;
  for (const v of data) {
    const o = v.open[0]?.count ?? 0;
    const r = v.resolved[0]?.count ?? 0;
    const m = v.mine[0]?.count ?? 0;
    if (o) open[v.track_id] = o;
    if (r) resolved[v.track_id] = r;
    if (m) mine[v.track_id] = m;
  }
  return { open, resolved, mine };
}
