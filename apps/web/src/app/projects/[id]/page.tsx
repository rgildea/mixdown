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
import { getReviewStatus } from "@/lib/reviews";
import { Fragment } from "react";
import { approvedCount, nameList, trackStatus } from "@/lib/review-rules";
import { ChangeRequests, StatusCell } from "@/components/review-status";
import { LocalDate } from "@/components/local-date";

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
      "id, title, artist, project_studio_notes (client_name), songs!songs_project_fkey (id, title, position, created_at, current_version_id, mix_versions!mix_versions_song_id_fkey (id, version_number, original_filename, size_bytes, duration_ms), comments!comments_song_id_fkey (count))",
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

  // Review status per track (ADR 0020, #93) and the latest submitted review (the full record is #235).
  const [statusRows, latest] = await Promise.all([
    getReviewStatus(project.id),
    supabase
      .from("review_submissions")
      .select("id, note, display_name, created_at, review_actions (song_id, action)")
      .eq("project_id", project.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (latest.error) throw latest.error;
  const statusOf = new Map(statusRows.map((r) => [r.song_id, trackStatus(r)]));
  const requestsOf = new Map(statusRows.map((r) => [r.song_id, r.requests ?? []]));
  const approved = approvedCount(tracks.map((t) => statusOf.get(t.id) ?? trackStatus(undefined)));
  const review = latest.data;
  const titleOf = new Map(tracks.map((t) => [t.id, t.title]));
  const reviewed = (action: string) =>
    (review?.review_actions ?? []).filter((a) => a.action === action).map((a) => titleOf.get(a.song_id) ?? "a deleted track");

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
          <p className="text-sm text-subtle">
            <span>{[project.artist, trackCount(tracks.length)].filter(Boolean).join(" · ")}</span>
            {approved && <span className="text-foreground"> · {approved}</span>}
          </p>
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
                <th scope="col" className="w-24 px-4 py-2 font-normal">VERSION</th>
                <th scope="col" className="w-[270px] px-4 py-2 font-normal max-sm:hidden">STATUS</th>
                <th scope="col" className="w-28 px-4 py-2 font-normal max-sm:hidden">COMMENTS</th>
              </tr>
            </thead>
            <tbody>
              {tracks.map((t, i) => {
                const current = currentVersion(t.mix_versions, t.current_version_id);
                const status = statusOf.get(t.id) ?? trackStatus(undefined);
                const requests = requestsOf.get(t.id) ?? [];
                return (
                  <Fragment key={t.id}>
                  <tr aria-label={t.title} className="border-t border-line first:border-t-0 align-baseline">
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
                      {status.kind !== "none" && (
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 sm:hidden">
                          <StatusCell status={status} />
                        </div>
                      )}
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
                    <td className="px-4 py-2.5 max-sm:hidden" data-testid="track-status">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <StatusCell status={status} />
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-sm text-subtle max-sm:hidden">{comments(t)}</td>
                  </tr>
                  {requests.length > 0 && (
                    // What the client asked to change on this version (option A, 2026-11-26): a to-do list per track.
                    <tr aria-label={`Change requests on ${t.title}`}>
                      <td className="max-sm:hidden" />
                      <td colSpan={4} className="px-4 pb-3 max-sm:pl-4">
                        <ChangeRequests songId={t.id} requests={requests} durationMs={current?.duration_ms ?? null} />
                      </td>
                    </tr>
                  )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {review && (
        <section aria-label="Latest review" className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 className="text-heading font-semibold">Latest review</h2>
            <span className="text-sm text-subtle">
              {review.display_name} · <LocalDate iso={review.created_at} />
            </span>
          </div>
          {(reviewed("approve").length > 0 || reviewed("request_changes").length > 0) && (
            <p className="flex flex-wrap gap-x-3 text-sm">
              {reviewed("approve").length > 0 && <span className="text-success">Approved {nameList(reviewed("approve"))}</span>}
              {reviewed("request_changes").length > 0 && (
                <span className="text-danger">Changes requested on {nameList(reviewed("request_changes"))}</span>
              )}
            </p>
          )}
          {review.note && <p className="whitespace-pre-wrap border-l-2 border-line-strong pl-2.5">{review.note}</p>}
          <p className="text-xs text-subtle">Names are typed by your client and aren&apos;t verified.</p>
        </section>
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
