import Link from "next/link";
import type { ReactNode } from "react";
import { createClient } from "@/lib/supabase/server";
import { LocalDate } from "@/components/local-date";
import { TrackMeter } from "@/components/track-meter";
import { lastUpdated } from "@/lib/project-rules";
import { getReviewStatus } from "@/lib/reviews";
import { projectStatus, trackStatus, type ProjectStatus } from "@/lib/review-rules";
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
  status: ProjectStatus;
};

/**
 * A workspace's projects, active or archived (#136), newest activity first, each with its review status (ADR 0020,
 * #93). The caller authorizes (getCurrentWorkspace); RLS limits the rows too. One status call per project: fine at a
 * studio's scale; #229 may fold it into one query with the "whose turn" stage.
 */
export async function loadProjects(workspaceId: string, archived: boolean): Promise<ProjectRow[]> {
  const supabase = await createClient();
  const query = supabase
    .from("projects")
    .select("id, title, artist, created_at, tracks!tracks_project_fkey (id, created_at)")
    .eq("workspace_id", workspaceId);
  const { data, error } = await (archived ? query.not("archived_at", "is", null) : query.is("archived_at", null));
  if (error) throw error;
  const rows = data
    .map((p) => ({ ...p, updated: lastUpdated(p, p.tracks) }))
    .sort((a, b) => b.updated.localeCompare(a.updated));
  const statuses = await Promise.all(
    rows.map(async (p) => projectStatus((await getReviewStatus(p.id)).map((r) => trackStatus(r)))),
  );
  return rows.map((p, i) => ({ id: p.id, title: p.title, artist: p.artist, tracks: p.tracks.length, updated: p.updated, status: statuses[i] }));
}

/** The track sheet of projects (#199, mockup "Home 1"); `action` adds a last column (Unarchive on the archived list). */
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
        <thead className="bg-surface-sunken font-mono text-xs text-faint">
          <tr className="border-b border-line">
            <th scope="col" className="px-4 py-2 font-normal">PROJECT</th>
            <th scope="col" className={cx("w-20 px-4 py-2 font-normal", action && "max-sm:hidden")}>TRACKS</th>
            <th scope="col" className="w-44 px-4 py-2 font-normal max-sm:hidden">STATUS</th>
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
              {/* max-w-0: the cell takes the free width but no more, so a long title or artist ends in an ellipsis inside the
                  card instead of widening the table past it and pushing TRACKS off a phone (#694). */}
              <td className="max-w-0 px-4 py-2.5">
                <div className="flex min-w-0 items-center gap-3">
                  <TrackMeter count={p.tracks} />
                  <div className="min-w-0">
                    <Link
                      href={`/projects/${p.id}`}
                      className="block truncate font-medium underline decoration-line-strong underline-offset-4 hover:decoration-line-active"
                    >
                      {p.title}
                    </Link>
                    {p.artist && <p className="truncate text-xs text-subtle">{p.artist}</p>}
                  </div>
                </div>
              </td>
              <td className={cx("px-4 py-2.5 font-mono text-sm text-subtle", action && "max-sm:hidden")}>{p.tracks || "—"}</td>
              <td className="px-4 py-2.5 max-sm:hidden">
                {/* While the project uploads, its progress in place of the status (#365). */}
                <RowUploadStatus id={p.id} title={p.title}>
                  <ProjectStatusTag status={p.status} />
                </RowUploadStatus>
              </td>
              <td className="px-4 py-2.5 text-sm text-subtle max-sm:hidden">
                <ProjectUpdatedCell id={p.id}>
                  <LocalDate iso={p.updated} />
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
