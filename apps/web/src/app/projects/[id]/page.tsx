import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getCurrentWorkspace } from "@/lib/workspace";
import { formatBytes } from "@/lib/upload-rules";
import { currentVersion } from "@/lib/version-rules";
import { isUuid } from "@/lib/comment-rules";
import { sortTracks, trackCount, trackNumber } from "@/lib/project-rules";
import { DeletedAlert } from "@/components/deleted-alert";
import { StudioOnly } from "@/components/studio-only";
import { ButtonLink } from "@/components/ui";
import { EditDetails } from "./edit-details";
import { DeleteProject } from "./delete-project";
import { SharePanel } from "./share-panel";
import { siteUrl } from "@/lib/site-url";

// A project and its tracks (#199, approved mockup): the track sheet, Add track (the page's one primary action), Edit
// details and Delete. Studio members only: scoped to the user's own workspace, not just RLS, because a song guest can
// read a project too (ADR 0017); a foreign project is simply not found.
export default async function ProjectPage({ params }: PageProps<"/projects/[id]">) {
  const { id } = await params;
  if (!isUuid(id)) notFound();

  const workspace = await getCurrentWorkspace();
  const supabase = await createClient();
  const { data: project, error } = await supabase
    .from("projects")
    .select(
      "id, title, artist, project_studio_notes (client_name), songs!songs_project_fkey (id, title, position, created_at, current_version_id, mix_versions!mix_versions_song_id_fkey (id, version_number, original_filename, size_bytes), comments!comments_song_id_fkey (count))",
    )
    .eq("id", id)
    .eq("workspace_id", workspace.id)
    .maybeSingle();
  if (error) throw error;
  if (!project) notFound();

  const tracks = sortTracks(project.songs);
  const clientName = project.project_studio_notes[0]?.client_name ?? null;
  // The project's active share link, if any (readable only by studio members, via RLS). #20: one link per project.
  const { data: link, error: linkError } = await supabase
    .from("share_links")
    .select("token")
    .eq("project_id", project.id)
    .is("revoked_at", null)
    .maybeSingle();
  if (linkError) throw linkError;
  // Built from the environment, not request headers, so no proxy header can change the domain (ADR 0005).
  // On a Vercel preview it points at that deployment (#108), which is behind Deployment Protection:
  // send clients links copied on production.
  const shareUrl = link ? `${siteUrl()}/s/${link.token}` : null;
  const comments = (t: (typeof tracks)[number]) => t.comments[0]?.count ?? 0;

  return (
    <main className="flex flex-col gap-6">
      <DeletedAlert />
      {/* PageHeader's layout, written out: Edit details opens a <dialog>, which can't sit inside its meta <p>. */}
      <div className="flex items-end justify-between gap-4 max-sm:flex-col max-sm:items-start">
        <div className="flex flex-col gap-1">
          <Link href="/projects" className="text-sm text-subtle hover:text-foreground">
            ← Projects
          </Link>
          <h1 className="text-title font-semibold">{project.title}</h1>
          <p className="text-sm text-subtle">{[project.artist, trackCount(tracks.length)].filter(Boolean).join(" · ")}</p>
          <div className="flex flex-wrap items-baseline gap-x-3 text-sm text-subtle">
            {clientName && (
              <span>
                Client: {clientName}
                <StudioOnly />
              </span>
            )}
            <EditDetails projectId={project.id} title={project.title} artist={project.artist} clientName={clientName} />
          </div>
        </div>
        <ButtonLink href={`/projects/${project.id}/tracks/new`} variant="primary">
          Add track
        </ButtonLink>
      </div>

      {tracks.length === 0 ? (
        <section aria-label="Tracks" className="flex flex-col gap-1 rounded-card border border-dashed border-line-strong p-4">
          <h2 className="font-medium">No tracks yet</h2>
          <p className="text-sm text-subtle">Add the first track, or delete the project.</p>
        </section>
      ) : (
        <div className="overflow-hidden rounded-card border border-line bg-surface">
          <table className="w-full table-fixed border-collapse text-left" aria-label="Tracks">
            <thead className="bg-surface-sunken font-mono text-xs text-faint">
              <tr className="border-b border-line">
                <th scope="col" className="w-14 px-4 py-2 font-normal">TRK</th>
                <th scope="col" className="px-4 py-2 font-normal">TITLE</th>
                <th scope="col" className="w-28 px-4 py-2 font-normal">VERSION</th>
                <th scope="col" className="w-28 px-4 py-2 font-normal max-sm:hidden">COMMENTS</th>
              </tr>
            </thead>
            <tbody>
              {tracks.map((t, i) => {
                const current = currentVersion(t.mix_versions, t.current_version_id);
                return (
                  <tr key={t.id} className="border-t border-line first:border-t-0 align-baseline">
                    <td className="px-4 py-2.5 font-mono text-sm text-subtle">{trackNumber(i)}</td>
                    <td className="min-w-0 px-4 py-2.5">
                      <Link
                        href={`/songs/${t.id}`}
                        className="block truncate font-medium underline decoration-line-strong underline-offset-4 hover:decoration-line-active"
                      >
                        {t.title}
                      </Link>
                      <p className="truncate text-xs text-faint">
                        {current ? `${current.original_filename} · ${formatBytes(current.size_bytes)}` : "No mix yet"}
                      </p>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-sm text-subtle">
                      {current ? (
                        <>
                          v{current.version_number}
                          {t.mix_versions.length > 1 && <span className="text-faint"> of {t.mix_versions.length}</span>}
                        </>
                      ) : (
                        <span className="text-faint">—</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-sm text-subtle max-sm:hidden">{comments(t)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <SharePanel projectId={project.id} projectTitle={project.title} url={shareUrl} />

      <DeleteProject
        projectId={project.id}
        title={project.title}
        trackTitles={tracks.map((t) => t.title)}
        versionCount={tracks.reduce((n, t) => n + t.mix_versions.length, 0)}
        commentCount={tracks.reduce((n, t) => n + comments(t), 0)}
        activeLinkCount={link ? 1 : 0}
      />
    </main>
  );
}
