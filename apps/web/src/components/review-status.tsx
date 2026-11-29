import { Tag } from "@/components/ui";
import { nameList, type ProjectStatus, type TrackStatus } from "@/lib/review-rules";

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
