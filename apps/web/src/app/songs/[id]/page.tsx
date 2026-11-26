import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentWorkspace } from "@/lib/workspace";
import { getSessionUser } from "@/lib/auth";
import { presignPlayback } from "@/lib/r2";
import { MixCard } from "@/components/mix-card";
import { getCommenter, getSongComments } from "@/lib/comments";
import { LocalDate } from "@/components/local-date";
import { SharePanel } from "./share-panel";
import { NewVersionForm } from "./new-version-form";
import { DeleteSong } from "./delete-song";
import { currentVersion, latestVersion, nextVersionNumber, pickVersion } from "@/lib/version-rules";
import { siteUrl } from "@/lib/site-url";
import { EmptyState, PageHeader } from "@/components/ui";
import { sortTracks, trackNumber } from "@/lib/project-rules";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function SongPage({ params, searchParams }: PageProps<"/songs/[id]">) {
  const { id } = await params;
  const { v } = await searchParams;
  if (!UUID.test(id)) notFound();

  // Pages authorize themselves. Scoped to the user's own workspace explicitly, not just via RLS:
  // once share links grant clients read access (ADR 0005), RLS alone would let a user who redeemed
  // another studio's link see that song here. Clients use /s/[token] instead. A foreign song is
  // simply not found, indistinguishable from a missing one (no existence leak).
  const workspace = await getCurrentWorkspace();
  const supabase = await createClient();
  const { data: song, error } = await supabase
    .from("songs")
    .select("id, title, created_at, current_version_id, project_id, projects!songs_project_fkey (id, title, artist, project_studio_notes (client_name)), mix_versions!mix_versions_song_id_fkey (id, version_number, object_key, original_filename, size_bytes, duration_ms, peaks, loudness, integrated_lufs, sample_peak_dbfs, created_at)")
    .eq("id", id)
    .eq("workspace_id", workspace.id)
    .maybeSingle();
  if (error) throw error;
  if (!song) notFound();

  // Its place in the project (#199): "Track 02 of 4" on an album; a single just names its artist.
  const { data: siblings, error: siblingsError } = await supabase
    .from("songs")
    .select("id, position, created_at")
    .eq("project_id", song.project_id);
  if (siblingsError) throw siblingsError;
  const tracks = sortTracks(siblings);
  const index = tracks.findIndex((t) => t.id === song.id);
  const project = song.projects;
  const clientName = project.project_studio_notes[0]?.client_name ?? null;

  // `?v=N` opens that version (#87), else the song's current version (#90).
  const mix = pickVersion(song.mix_versions, v, song.current_version_id);
  const current = currentVersion(song.mix_versions, song.current_version_id);
  // A fresh 1-hour signed URL on every request (ADR 0003): refreshing the page restores playback.
  const audioUrl = mix ? await presignPlayback(mix.object_key) : null;
  const comments = mix ? await getSongComments(song.id) : {};
  const user = await getSessionUser();

  // The active share link, if any (readable only by studio members, via RLS).
  const { data: link } = await supabase
    .from("share_links")
    .select("token")
    .eq("song_id", song.id)
    .is("revoked_at", null)
    .maybeSingle();
  // Built from the environment, not request headers, so no proxy header can change the domain (ADR 0005).
  // On a Vercel preview it points at that deployment (#108), which is behind Deployment Protection:
  // send clients links copied on production.
  const shareUrl = link ? `${siteUrl()}/s/${link.token}` : null;

  return (
    <main className="flex flex-col gap-6">
      <PageHeader
        title={song.title}
        back={{ href: `/projects/${project.id}`, label: project.title }}
        meta={
          <>
            {tracks.length > 1 && (
              <>
                Track <span className="font-mono">{trackNumber(index)}</span> of {tracks.length} ·{" "}
              </>
            )}
            {project.artist ? `${project.artist} · ` : ""}
            Created <LocalDate iso={song.created_at} />
          </>
        }
      />

      {mix && audioUrl ? (
        <MixCard
          songId={song.id}
          versions={song.mix_versions}
          initialVersionId={mix.id}
          currentVersionId={current?.id ?? mix.id}
          canSetCurrent={true}
          audioUrl={audioUrl}
          comments={comments}
          commenter={await getCommenter(user)}
          postVariant="secondary"
        />
      ) : (
        <EmptyState
          aria-label="Mix"
          title="No mix uploaded"
          description="The upload for this song didn't finish. Upload the mix below."
        />
      )}

      <NewVersionForm songId={song.id} nextVersion={nextVersionNumber(latestVersion(song.mix_versions)?.version_number)} />

      <SharePanel songId={song.id} url={shareUrl} />

      <DeleteSong
        songId={song.id}
        projectId={project.id}
        title={song.title}
        clientName={clientName}
        versionCount={song.mix_versions.length}
        commentCount={Object.values(comments).reduce((n, cs) => n + cs.length, 0)}
        hasActiveLink={link !== null}
      />
    </main>
  );
}
