import Link from "next/link";
import { Tag, cx } from "@/components/ui";
import { LocalDate, RelativeDate } from "@/components/local-date";
import { nameList, type TrackStatus, type Withdrawn } from "@/lib/review-rules";
import type { ListStatus } from "@/lib/project-rules";
import { deliveredLabel, type DeliveredItem } from "@/lib/delivery-rules";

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

/**
 * A delivered track's status (#103, mockup B): "Delivered v3 for approved v2" in place of its approval, then what is
 * still open on the current version (Changes requested, "v4 in review").
 */
export function DeliveredStatus({ item, status }: { item: DeliveredItem; status: TrackStatus }) {
  const { tag, note } = deliveredLabel(item);
  return (
    <>
      <Tag tone="success">{tag}</Tag>
      {note && <span className="text-xs text-subtle">{note}</span>}
      {status.kind === "changes" && <Tag tone="danger">Changes requested</Tag>}
      {status.kind === "review" && status.currentVersion !== null && status.currentVersion !== item.versionNumber && (
        <Tag>v{status.currentVersion} in review</Tag>
      )}
    </>
  );
}

/**
 * A project's status on the projects list (#93, #697): Released, Waiting for payment, Approved, Changes requested,
 * "n of m approved", In review. Under Waiting for payment, whether the client says they've paid (#728).
 */
export function ProjectStatusTag({ status }: { status: ListStatus }) {
  if (status.kind === "none") return null;
  if (status.kind === "released") return <Tag tone="success">Released</Tag>;
  if (status.kind === "payment") {
    return (
      <div className="flex flex-col items-start gap-1">
        <Tag tone="accent">Waiting for payment</Tag>
        {status.claimed && <span className="text-xs text-foreground">Client says they&apos;ve paid</span>}
      </div>
    );
  }
  if (status.kind === "approved") return <Tag tone="success">Approved</Tag>;
  if (status.kind === "changes") return <Tag tone="danger">Changes requested</Tag>;
  if (status.kind === "partial") return <span className="text-sm text-subtle">{status.approved} of {status.total} approved</span>;
  return <Tag>In review</Tag>;
}

/**
 * Whether a client has opened the project's live link (#727, ADR 0033): "Not opened yet", or "Opened 2 h ago" with the
 * latest time. It never says who: anyone with the link counts.
 */
export function LinkOpenedTag({ at }: { at: string | null }) {
  return (
    <Tag className="my-0.5 align-middle" data-testid="link-opened">
      <span className="sr-only">Review link: </span>
      {at ? <span>Opened <RelativeDate iso={at} midSentence /></span> : "Not opened yet"}
    </Tag>
  );
}

/**
 * The quiet withdrawn-approval line (#235): "Approved by D.K. Nov 30 · withdrawn Dec 1", the latest withdrawn approval
 * of the track's current version, linking to the track's block on the approval record. The status tag is unchanged.
 */
export function WithdrawnLine({ withdrawn, href, className }: { withdrawn: Withdrawn; href: string; className?: string }) {
  return (
    <Link
      href={href}
      data-testid="withdrawn-line"
      className={cx(
        "block w-fit max-w-full truncate text-xs text-subtle underline decoration-line underline-offset-4 hover:text-foreground hover:decoration-line-active",
        className,
      )}
    >
      Approved by {withdrawn.name} <LocalDate iso={withdrawn.approved_at} format="day" /> · withdrawn{" "}
      <LocalDate iso={withdrawn.withdrawn_at} format="day" />
    </Link>
  );
}
