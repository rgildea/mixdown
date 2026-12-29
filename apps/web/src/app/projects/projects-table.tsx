import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { createClient } from "@/lib/supabase/server";
import { RelativeDate } from "@/components/local-date";
import { TrackMeter } from "@/components/track-meter";
import { trackCount } from "@/lib/project-rules";
import { isClosed } from "@/lib/link-rules";
import { openComments } from "@/lib/review-rules";
import { groupByTurn, partlyApproved, projectStage, rowNextStep, type Stage, type Turn } from "@/lib/stage-rules";
import { StageTag } from "@/components/review-status";
import { cx } from "@/components/ui";
import { ProjectDropRow, ProjectUpdatedCell } from "./projects-drop";
import { RowUploadStatus } from "./upload-progress";

export type ProjectRow = {
  id: string;
  title: string;
  artist: string | null;
  clientName: string | null;
  tracks: number;
  updated: string;
  stage: Stage;
  turn: Turn;
  /** The studio's next step, or what an unpaid delivery waits for (rowNextStep). */
  next: string | null;
  /** "2 of 4 approved" while in review. */
  approved: string | null;
  /** When a client last opened the live link (#727); null: not yet. */
  openedAt: string | null;
  /** A link is out, even one past its closing date. */
  linked: boolean;
  /** The project has a review, so an approval record (#235). */
  reviewed: boolean;
  /** Open comments on its tracks' current versions: the studio's fix list (#292, #697). */
  open: number;
};

/**
 * A workspace's projects, active or archived (#136), the latest thing to happen first, each with its stage and whose
 * turn it is (#229). The caller authorizes (getCurrentWorkspace); RLS limits the rows too. Two requests however many
 * projects there are.
 */
export async function loadProjects(workspaceId: string, archived: boolean): Promise<ProjectRow[]> {
  const supabase = await createClient();
  // One request, its filters on the server: every project's live link and when it was opened (#727), its active
  // delivery (#103, at most one) and each track's open comments on its current version (#292), counted by the database.
  // No id list goes in the URL, which a big studio's catalogue would push past the gateway's URL limit.
  const query = supabase
    .from("projects")
    .select(
      `id, title, artist, payment_required,
       project_studio_notes (client_name),
       review_submissions (count),
       share_links!share_links_project_id_fkey (expires_at, share_link_opens (last_opened_at)),
       deliveries!deliveries_project_id_fkey (payment, paid_at, payment_claimed_at),
       tracks!tracks_project_fkey (
         current:versions!tracks_current_version_fkey (open:comments!comments_track_id_version_id_fkey (count)))`,
    )
    .eq("workspace_id", workspaceId)
    .is("share_links.revoked_at", null)
    .is("deliveries.withdrawn_at", null)
    .is("deliveries.replaced_by", null)
    // Open threads (#266): unresolved top-level comments that aren't deleted placeholders, never replies.
    .is("tracks.current.open.resolved_at", null)
    .is("tracks.current.open.parent_id", null)
    .is("tracks.current.open.deleted_at", null);
  const [projects, progress] = await Promise.all([
    archived ? query.not("archived_at", "is", null) : query.is("archived_at", null),
    supabase.rpc("project_progress", { p_workspace_id: workspaceId, p_archived: archived }),
  ]);
  if (projects.error) throw projects.error;
  if (progress.error) throw progress.error;
  const progressOf = new Map(progress.data.map((r) => [r.project_id, r]));
  const now = new Date();
  return projects.data
    .flatMap((p): ProjectRow[] => {
      const r = progressOf.get(p.id);
      if (!r) return []; // created or archived between the two requests: the next load has it
      const link = p.share_links[0] ?? null;
      const delivery = p.deliveries[0] ?? null;
      const { stage, turn } = projectStage({
        ...r,
        linkLive: link !== null && !isClosed(link.expires_at, now),
        delivery: delivery && { awaitingPayment: delivery.payment === "required" && delivery.paid_at === null, claimed: delivery.payment_claimed_at !== null },
      });
      return [
        {
          id: p.id,
          title: p.title,
          artist: p.artist,
          clientName: p.project_studio_notes[0]?.client_name ?? null,
          tracks: p.tracks.length,
          updated: r.updated_at,
          stage,
          turn,
          next: rowNextStep({ ...r, stage, turn, paymentRequired: p.payment_required }),
          approved: stage === "review" ? partlyApproved(r) : null,
          openedAt: link?.share_link_opens?.last_opened_at ?? null,
          linked: link !== null,
          reviewed: (p.review_submissions[0]?.count ?? 0) > 0,
          open: p.tracks.reduce((n, t) => n + (t.current?.open[0]?.count ?? 0), 0),
        },
      ];
    })
    .sort((a, b) => b.updated.localeCompare(a.updated));
}

/**
 * The track sheet of projects (#199): on the Projects page grouped by whose turn it is (#229, mockup list A), each row
 * with its stage and, under it, the next step. The archived list has no groups, next steps or open comment
 * counts, only stages: nothing there is waiting on anyone. `action` is each row's last column: the ⋯ menu (#615), or
 * Unarchive on the archived list. On a phone (#697) the row is the title, then artist and track count, then
 * the stage and its line.
 */
export function ProjectsTable({
  projects,
  label,
  grouped = false,
  action,
}: {
  projects: ProjectRow[];
  label: string;
  /** By whose turn it is, with next steps: the active list. */
  grouped?: boolean;
  action: (p: ProjectRow) => ReactNode;
}) {
  const row = (p: ProjectRow) => (
    // A drop target on the Projects page (#329): files dropped on the row become new tracks in that project.
    <ProjectDropRow key={p.id} id={p.id} aria-label={p.title} className="border-t border-line">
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
            {/* Only the artist gives way: it ends in an ellipsis so the count always shows. */}
            <p data-testid="project-meta" className="flex min-w-0 items-baseline gap-1 text-xs text-subtle">
              {p.artist && <span className="min-w-0 truncate">{p.artist}</span>}
              {p.artist && <span aria-hidden="true">·</span>}
              <span className="shrink-0">{trackCount(p.tracks)}</span>
            </p>
            {/* The stage again for a phone, where STAGE is hidden: CSS shows one copy at a time. Upload progress stays in
                STAGE only, as before #697 (its test ids must be unique per row). */}
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 sm:hidden">
              <StageTag stage={p.stage} />
              {grouped && <StageLine row={p} />}
            </div>
          </div>
        </div>
      </td>
      <td className="px-4 py-2.5 max-sm:hidden">
        {/* While the project uploads, its progress in place of the stage (#365). */}
        <RowUploadStatus id={p.id} title={p.title}>
          <div className="flex flex-col items-start gap-1">
            <StageTag stage={p.stage} />
            {grouped && <StageLine row={p} />}
          </div>
        </RowUploadStatus>
      </td>
      <td className="px-4 py-2.5 text-sm whitespace-nowrap text-subtle max-sm:hidden">
        <ProjectUpdatedCell id={p.id}>
          <RelativeDate iso={p.updated} />
        </ProjectUpdatedCell>
      </td>
      <td className="px-4 py-2.5 text-right whitespace-nowrap max-sm:pl-0 max-sm:pr-3">{action(p)}</td>
    </ProjectDropRow>
  );
  return (
    <div className="overflow-hidden rounded-card border border-line bg-surface">
      <table className="w-full border-collapse text-left" aria-label={label}>
        <thead className="bg-surface-sunken font-mono text-xs text-subtle">
          <tr>
            <th scope="col" className="px-4 py-2 font-normal">PROJECT</th>
            <th scope="col" className="w-60 px-4 py-2 font-normal max-sm:hidden lg:w-85">STAGE</th>
            <th scope="col" className="w-28 px-4 py-2 font-normal max-sm:hidden">UPDATED</th>
            <th scope="col" className="w-px px-4 py-2 font-normal max-sm:pl-0 max-sm:pr-3">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        {!grouped ? (
          <tbody>{projects.map(row)}</tbody>
        ) : (
          groupByTurn(projects).map((g) => (
            <tbody key={g.turn}>
              <tr className="border-t border-line bg-surface-sunken">
                <th scope="rowgroup" colSpan={4} className={cx("px-4 py-2 text-sm font-medium", g.turn === "studio" ? "text-foreground" : "text-subtle")}>
                  {g.label} <span className="ml-1 font-mono text-xs font-normal text-subtle">{g.projects.length}</span>
                </th>
              </tr>
              {g.projects.map(row)}
            </tbody>
          ))
        )}
      </table>
    </div>
  );
}

/** The line under a row's stage: the next step, or in review whether the client has looked, then the open comments. */
function StageLine({ row }: { row: ProjectRow }) {
  const parts: { key: string; part: ReactNode }[] = [];
  if (row.next) parts.push({ key: "next", part: row.next });
  if (row.stage === "review") {
    parts.push({ key: "opened", part: row.openedAt ? <>Opened <RelativeDate iso={row.openedAt} midSentence /></> : "Not opened yet" });
  }
  if (row.approved) parts.push({ key: "approved", part: row.approved });
  if (row.open > 0) parts.push({ key: "open", part: <span className="font-medium text-accent-text">{openComments(row.open)}</span> });
  if (parts.length === 0) return null;
  return (
    <span className="text-xs text-subtle" data-testid="stage-line">
      {parts.map(({ key, part }, i) => (
        <Fragment key={key}>
          {i > 0 && " "}
          <span className={cx(i > 0 && "whitespace-nowrap")}>
            {i > 0 && "· "}
            {part}
          </span>
        </Fragment>
      ))}
    </span>
  );
}
