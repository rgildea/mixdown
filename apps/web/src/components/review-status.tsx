import Link from "next/link";
import { Tag, cx } from "@/components/ui";
import { LocalDate } from "@/components/local-date";
import { nameList, type TrackStatus, type Withdrawn } from "@/lib/review-rules";
import { STAGE_LABEL, type Stage } from "@/lib/stage-rules";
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

const STAGE_TONE = { draft: "neutral", review: "neutral", changes: "danger", approved: "success", payment: "accent", delivered: "success" } as const;

/** A project's stage (#229), on the Projects list and in the project header. */
export function StageTag({ stage }: { stage: Stage }) {
  return <Tag tone={STAGE_TONE[stage]} data-testid="stage">{STAGE_LABEL[stage]}</Tag>;
}

/** The caution about a verdict with no play recorded (#956, unplayedLine): links to the track's block on the approval record. */
export function UnplayedLine({ text, href }: { text: string; href: string }) {
  return (
    <Link
      href={href}
      data-testid="unplayed-line"
      className="block w-fit max-w-full text-xs text-accent-text underline decoration-accent-line underline-offset-4 wrap-anywhere"
    >
      {text}
    </Link>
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
