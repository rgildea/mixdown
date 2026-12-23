import Link from "next/link";
import type { ReactNode } from "react";
import { createClient } from "@/lib/supabase/server";
import { RelativeDate } from "@/components/local-date";
import { TrackMeter } from "@/components/track-meter";
import { lastUpdated, listStatus, trackCount, type ListStatus } from "@/lib/project-rules";
import { getReviewStatus } from "@/lib/reviews";
import { openComments, projectStatus, trackStatus } from "@/lib/review-rules";
import { ProjectStatusTag } from "@/components/review-status";
import { cx } from "@/components/ui";
import { ProjectDropRow, ProjectUpdatedCell } from "./projects-drop";
import { RowUploadStatus } from "./upload-progress";

export type ProjectRow = {
  id: string;
  title: string;
  artist: string | null;
  tracks: number;
  updated: string;
  status: ListStatus;
  /** Open comments on its tracks' current versions: the studio's fix list (#292, #697). */
  open: number;
};

/**
 * A workspace's projects, active or archived (#136), newest activity first, each with its furthest status (review,
 * ADR 0020 #93, or its active delivery, #697) and open comments. The caller authorizes (getCurrentWorkspace); RLS limits
 * the rows too. One status call per project: fine at a studio's scale; #229 may fold it into one query with the
 * "whose turn" stage.
 */
export async function loadProjects(workspaceId: string, archived: boolean): Promise<ProjectRow[]> {
  const supabase = await createClient();
  // One request, its filters on the server: every project's active delivery (#103, at most one) and each track's
  // open comments on its current version (#292), counted by the database. No id list goes in the URL, which a big
  // studio's catalogue would push past the gateway's URL limit.
  const query = supabase
    .from("projects")
    .select(
      `id, title, artist, created_at,
       deliveries!deliveries_project_id_fkey (payment, paid_at, payment_claimed_at),
       tracks!tracks_project_fkey (id, created_at,
         current:versions!tracks_current_version_fkey (open:comments!comments_track_id_version_id_fkey (count)))`,
    )
    .eq("workspace_id", workspaceId)
    .is("deliveries.withdrawn_at", null)
    .is("deliveries.replaced_by", null)
    // Open threads (#266): unresolved top-level comments that aren't deleted placeholders, never replies.
    .is("tracks.current.open.resolved_at", null)
    .is("tracks.current.open.parent_id", null)
    .is("tracks.current.open.deleted_at", null);
  const { data, error } = await (archived ? query.not("archived_at", "is", null) : query.is("archived_at", null));
  if (error) throw error;
  const rows = data
    .map((p) => ({ ...p, updated: lastUpdated(p, p.tracks) }))
    .sort((a, b) => b.updated.localeCompare(a.updated));
  const statuses = await Promise.all(
    rows.map(async (p) => projectStatus((await getReviewStatus(p.id)).map((r) => trackStatus(r)))),
  );
  return rows.map((p, i) => ({
    id: p.id,
    title: p.title,
    artist: p.artist,
    tracks: p.tracks.length,
    updated: p.updated,
    status: listStatus(statuses[i], p.deliveries[0] ?? null),
    open: p.tracks.reduce((n, t) => n + (t.current?.open[0]?.count ?? 0), 0),
  }));
}

/**
 * The track sheet of projects (#199, mockup "Home 1"); `action` adds a last column (Unarchive on the archived list).
 * On a phone (#697) the row is the title, then artist, track count and open comments with the status tag beside them;
 * the tag wraps under them when they don't leave it room.
 */
export function ProjectsTable({
  projects,
  label,
  action,
}: {
  projects: ProjectRow[];
  label: string;
  action?: (p: ProjectRow) => ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-card border border-line bg-surface">
      <table className="w-full border-collapse text-left" aria-label={label}>
        <thead className="bg-surface-sunken font-mono text-xs text-subtle">
          <tr className="border-b border-line">
            <th scope="col" className="px-4 py-2 font-normal">PROJECT</th>
            <th scope="col" className="w-20 px-4 py-2 font-normal max-sm:hidden">TRACKS</th>
            <th scope="col" className="w-48 px-4 py-2 font-normal max-sm:hidden">STATUS</th>
            <th scope="col" className="w-28 px-4 py-2 font-normal max-sm:hidden">UPDATED</th>
            {action && (
              <th scope="col" className="w-px px-4 py-2 font-normal max-sm:pl-0 max-sm:pr-3">
                <span className="sr-only">Actions</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {projects.map((p) => (
            // A drop target on the Projects page (#329): files dropped on the row become new tracks in that project.
            <ProjectDropRow key={p.id} id={p.id} aria-label={p.title} className="border-t border-line first:border-t-0">
              {/* max-w-0: the cell takes the free width but no more, so a long title or artist ends in an ellipsis inside
                  the card instead of widening the table past it (#694). */}
              <td className="max-w-0 px-4 py-2.5">
                <div className="flex min-w-0 items-center gap-3">
                  <TrackMeter count={p.tracks} />
                  <div className="min-w-0 flex-1">
                    <Link
                      href={`/projects/${p.id}`}
                      className="block truncate font-medium underline decoration-line-strong underline-offset-4 hover:decoration-line-active"
                    >
                      {p.title}
                    </Link>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <Meta row={p} />
                      {/* The tag again for a phone, where STATUS is hidden: CSS shows one copy at a time. Upload
                          progress stays in STATUS only, as before #697 (its test ids must be unique per row). */}
                      <div className="sm:hidden">
                        <ProjectStatusTag status={p.status} />
                      </div>
                    </div>
                  </div>
                </div>
              </td>
              <td className="px-4 py-2.5 font-mono text-sm text-subtle max-sm:hidden">{p.tracks || "—"}</td>
              <td className="px-4 py-2.5 max-sm:hidden">
                {/* While the project uploads, its progress in place of the status (#365). */}
                <RowUploadStatus id={p.id} title={p.title}>
                  <ProjectStatusTag status={p.status} />
                </RowUploadStatus>
              </td>
              <td className="px-4 py-2.5 text-sm whitespace-nowrap text-subtle max-sm:hidden">
                <ProjectUpdatedCell id={p.id}>
                  <RelativeDate iso={p.updated} />
                </ProjectUpdatedCell>
              </td>
              {action && <td className="px-4 py-2.5 text-right whitespace-nowrap max-sm:pl-0 max-sm:pr-3">{action(p)}</td>}
            </ProjectDropRow>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The line under a project's title: its artist, then (on a phone, where TRACKS is hidden) its track count, then its
 * open comments. Only the artist gives way: it ends in an ellipsis so the counts always show.
 */
function Meta({ row }: { row: ProjectRow }) {
  const dot = <span aria-hidden="true">·</span>;
  return (
    <p data-testid="project-meta" className={cx("flex min-w-0 max-w-full items-baseline gap-1 text-xs text-subtle", !row.artist && !row.open && "sm:hidden")}>
      {row.artist && <span className="min-w-0 truncate">{row.artist}</span>}
      <span className="flex shrink-0 gap-1 sm:hidden">
        {row.artist && dot}
        <span>{trackCount(row.tracks)}</span>
      </span>
      {row.open > 0 && (
        <span className="flex shrink-0 gap-1">
          {row.artist ? dot : <span className="sm:hidden">{dot}</span>}
          <span className="font-medium text-accent-text">{openComments(row.open)}</span>
        </span>
      )}
    </p>
  );
}
