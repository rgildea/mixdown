import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { getSessionUser } from "@/lib/auth";
import { presignPlayback } from "@/lib/r2";
import { MixCard } from "@/components/mix-card";
import { getCommenter, getSongComments } from "@/lib/comments";
import { EmptyState, Wordmark } from "@/components/ui";
import { currentVersion, pickVersion } from "@/lib/version-rules";

export const metadata: Metadata = { robots: { index: false } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The client's view of a shared song (ADR 0005). Access comes only from RLS: a studio member, or a
// client whose grant's link is still active. Revoked/expired/never-granted all look the same (404).
export default async function ListenPage({ params, searchParams }: PageProps<"/listen/[songId]">) {
  const { songId } = await params;
  const { v } = await searchParams;
  if (!UUID.test(songId)) notFound();
  const user = await getSessionUser();
  if (!user) notFound();

  const supabase = await createClient();
  const { data: song, error } = await supabase
    .from("songs")
    .select("id, title, current_version_id, projects!songs_project_fkey (artist), mix_versions!mix_versions_song_id_fkey (id, version_number, object_key, original_filename, size_bytes, duration_ms, peaks, loudness, integrated_lufs, sample_peak_dbfs, created_at)")
    .eq("id", songId)
    .maybeSingle();
  if (error) throw error;
  if (!song) notFound();

  // Clients see every version (ADR 0003: RLS lets them read any version of a granted song). `?v=N` opens
  // that one (#87), else the current version the studio picked (#90): one link for the life of a song.
  const mix = pickVersion(song.mix_versions, v, song.current_version_id);
  const current = currentVersion(song.mix_versions, song.current_version_id);
  const audioUrl = mix ? await presignPlayback(mix.object_key) : null;
  const comments = mix ? await getSongComments(song.id) : {};
  // integrated_lufs / sample_peak_dbfs are read for loudness matching (#91); MixCard turns them into gains and
  // leaves the numbers out of the client's page.

  return (
    <main className="mx-auto flex w-full max-w-shell flex-col gap-6 px-6 py-10">
      <Wordmark />
      <div className="flex flex-col gap-1">
        <h1 className="text-title font-semibold">{song.title}</h1>
        {/* The project's artist (ADR 0017): readable by a guest of one of its songs. Never the studio's client name. */}
        {song.projects?.artist && <p className="text-sm text-subtle">{song.projects.artist}</p>}
      </div>
      {mix && audioUrl ? (
        <MixCard
          songId={song.id}
          versions={song.mix_versions}
          initialVersionId={mix.id}
          currentVersionId={current?.id ?? mix.id}
          canSetCurrent={false}
          audioUrl={audioUrl}
          comments={comments}
          commenter={await getCommenter(user)}
          postVariant="primary"
        />
      ) : (
        <EmptyState aria-label="Mix" title="No mix has been uploaded for this song yet." />
      )}
    </main>
  );
}
