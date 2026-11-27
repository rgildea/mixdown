import { Fragment } from "react";
import Link from "next/link";
import { Tag } from "@/components/ui";
import { trackHref } from "@/lib/project-rules";
import { nameList, noteParts, type ProjectStatus, type TrackStatus } from "@/lib/review-rules";

/** A track's review status (ADR 0020, #93): a tag plus who. The client's sheet after submitting, and the studio's pages. */
export function StatusCell({ status }: { status: TrackStatus }) {
  if (status.kind === "none") return null;
  if (status.kind === "approved") {
    return (
      <>
        <Tag tone="success">Approved</Tag>
        {status.requestedBy.length > 0 && <Tag tone="danger">Changes requested by {nameList(status.requestedBy)}</Tag>}
        <span className="text-xs text-subtle">
          {status.by}
          {status.recordedBy && ` · recorded by ${status.recordedBy}`}
          {status.also.length > 0 && ` · also ${nameList(status.also)}`}
        </span>
      </>
    );
  }
  if (status.kind === "changes") {
    return (
      <>
        <Tag tone="danger">Changes requested</Tag>
        <span className="text-xs text-subtle">
          {nameList(status.requestedBy)}
          {status.recordedBy && ` · recorded by ${status.recordedBy}`}
        </span>
      </>
    );
  }
  return status.approvedVersion !== null ? (
    <>
      <Tag tone="success">Approved v{status.approvedVersion}</Tag>
      <Tag>v{status.currentVersion} in review</Tag>
    </>
  ) : (
    <Tag>In review</Tag>
  );
}

/** A project's review status on the projects list (#93): Approved, Changes requested, "n of m approved", In review. */
export function ProjectStatusTag({ status }: { status: ProjectStatus }) {
  if (status.kind === "none") return null;
  if (status.kind === "approved") return <Tag tone="success">Approved</Tag>;
  if (status.kind === "changes") return <Tag tone="danger">Changes requested</Tag>;
  if (status.kind === "partial") return <span className="text-sm text-subtle">{status.approved} of {status.total} approved</span>;
  return <Tag>In review</Tag>;
}

/**
 * Open change requests on a track's current version, each with its track note (#93, option Y; studio view A): who
 * asked and what should change. Times in a note select the track on the project page at that point (#246).
 */
export function ChangeRequests({
  projectId,
  songId,
  requests,
  durationMs,
}: {
  projectId: string;
  songId: string;
  requests: readonly { name: string; note: string; recorder?: string | null }[];
  durationMs: number | null;
}) {
  return (
    <ul aria-label="Change requests" className="flex flex-col gap-1.5 border-l-2 border-danger-line pl-3 text-sm">
      {requests.map((r, i) => (
        <li key={i} className="grid grid-cols-[auto_1fr] gap-x-3">
          <span className="font-medium">
            {r.name}
            {r.recorder && <span className="block text-xs font-normal text-subtle">recorded by {r.recorder}</span>}
          </span>
          <span className="whitespace-pre-wrap break-words">
            {noteParts(r.note, durationMs).map((p, j) =>
              "ms" in p ? (
                <Link
                  key={j}
                  href={trackHref(projectId, songId, { t: Math.floor(p.ms / 1000) })}
                  className="font-mono text-accent-text underline decoration-accent-line underline-offset-4"
                >
                  {p.text}
                </Link>
              ) : (
                <Fragment key={j}>{p.text}</Fragment>
              ),
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}
