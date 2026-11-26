import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { sortTracks } from "@/lib/project-rules";
import { isUuid } from "@/lib/comment-rules";

export const metadata: Metadata = { robots: { index: false } };

// The old per-song listen page (ADR 0005). Since #20 the client's view is the project (ADR 0017): a bookmark of
// /listen/{song} lands on that song in its project's view, keeping `?v=N`. Reads through RLS, so a song the visitor
// can't access is a 404, as before.
export default async function ListenPage({ params, searchParams }: PageProps<"/listen/[songId]">) {
  const { songId } = await params;
  const { v } = await searchParams;
  if (!isUuid(songId)) notFound();
  const user = await getSessionUser();
  if (!user) notFound();

  const supabase = await createClient();
  const { data: song, error } = await supabase.from("songs").select("id, project_id").eq("id", songId).maybeSingle();
  if (error) throw error;
  if (!song) notFound();
  const { data: siblings, error: siblingsError } = await supabase
    .from("songs")
    .select("id, position, created_at")
    .eq("project_id", song.project_id);
  if (siblingsError) throw siblingsError;

  const query = new URLSearchParams({ track: String(sortTracks(siblings).findIndex((t) => t.id === song.id) + 1) });
  const version = Array.isArray(v) ? v[0] : v;
  if (typeof version === "string") query.set("v", version);
  redirect(`/review/${song.project_id}?${query}`);
}
