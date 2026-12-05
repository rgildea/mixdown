// Release files (#103, ADR 0025): the rules the release page, the project page and the delivery actions share. Pure, so
// every case has a unit test; the database (release_delivery, the delete triggers) is the real rule.

import { isUuid } from "./comment-rules";

/** The error code of a delete the active delivery refuses (the `*_refuse_delivered_delete` triggers). */
export const DELIVERED_DELETE = "MX423";
export const DELIVERED_DELETE_MESSAGE = "The released delivery lists this. Withdraw or replace the delivery first.";

export type Payment = "free" | "required";

/** A version as the release page needs it. */
export type DeliveryVersion = {
  id: string;
  version_number: number;
  name: string;
  original_filename: string;
  size_bytes: number;
  sha256: string | null;
  delivers_for_version_id: string | null;
};

/** Why a version goes out, as the release page words it under the track. */
export type DeliveryReason =
  | { kind: "render"; forVersion: number } // "Delivery render of approved v2"
  | { kind: "approved"; by: string | null; version: number } // "Approved by J.M." (or "Approved v2" when not current)
  | { kind: "unapproved"; changesBy: string[]; approvedVersion: number | null }; // a warning, never a block

/** What the review status says about a track, for the reasons. */
export type TrackApproval = {
  /** The newest version with a live approval (ADR 0020), or null. */
  approvedVersion: number | null;
  /** Who approved it, when it's the current version (project_review_status names only the current one's approver). */
  approvedBy: string | null;
  /** Who asked for changes on the current version. */
  changesBy: string[];
};

/** The version with this number, if the track has it. */
function byNumber(versions: readonly DeliveryVersion[], n: number | null): DeliveryVersion | null {
  return n === null ? null : (versions.find((v) => v.version_number === n) ?? null);
}

/**
 * The version a track delivers by default (ADR 0025): the newest delivery render of its approved version, else the
 * approved version, else the current one. Null for a track with no version.
 */
export function defaultDeliveryVersion(
  versions: readonly DeliveryVersion[],
  currentId: string | null,
  approvedVersion: number | null,
): DeliveryVersion | null {
  const approved = byNumber(versions, approvedVersion);
  if (approved) {
    const renders = versions.filter((v) => v.delivers_for_version_id === approved.id);
    if (renders.length) return renders.reduce((a, b) => (b.version_number > a.version_number ? b : a));
    return approved;
  }
  return versions.find((v) => v.id === currentId) ?? versions.reduce<DeliveryVersion | null>((a, b) => (a && a.version_number > b.version_number ? a : b), null);
}

/** Why `picked` goes out: a render of the approved version, the approved version, or a warning. */
export function deliveryReason(versions: readonly DeliveryVersion[], picked: DeliveryVersion, approval: TrackApproval): DeliveryReason {
  const approved = byNumber(versions, approval.approvedVersion);
  if (approved && picked.id === approved.id) return { kind: "approved", by: approval.approvedBy, version: approved.version_number };
  if (approved && picked.delivers_for_version_id === approved.id) return { kind: "render", forVersion: approved.version_number };
  return { kind: "unapproved", changesBy: approval.changesBy, approvedVersion: approved?.version_number ?? null };
}

/** The warning under an unapproved pick. It goes out as it is: never a block (ADR 0025). */
export function unapprovedWarning(r: Extract<DeliveryReason, { kind: "unapproved" }>, picked: number, names: (n: string[]) => string): string {
  const lead =
    r.approvedVersion !== null
      ? `Not the approved version: v${r.approvedVersion} is approved, v${picked} isn't.`
      : r.changesBy.length > 0
        ? `Not approved: ${names(r.changesBy)} asked for changes on v${picked}.`
        : "Not approved yet.";
  return `${lead} It goes out as it is if you release now.`;
}

/** Parses the release form: `{ projectId, payment, versions: [{ trackId, versionId }] }`. Null when anything is off. */
export function parseRelease(
  input: unknown,
): { projectId: string; payment: Payment; versions: { track_id: string; version_id: string }[] } | null {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return null;
  const { projectId, payment, versions } = input as Record<string, unknown>;
  if (typeof projectId !== "string" || !isUuid(projectId)) return null;
  if (payment !== "free" && payment !== "required") return null;
  if (!Array.isArray(versions) || versions.length === 0 || versions.length > 500) return null;
  const out: { track_id: string; version_id: string }[] = [];
  const seen = new Set<string>();
  for (const v of versions) {
    if (typeof v !== "object" || v === null) return null;
    const { trackId, versionId } = v as Record<string, unknown>;
    if (typeof trackId !== "string" || !isUuid(trackId) || typeof versionId !== "string" || !isUuid(versionId)) return null;
    if (seen.has(trackId)) return null;
    seen.add(trackId);
    out.push({ track_id: trackId, version_id: versionId });
  }
  return { projectId, payment, versions: out };
}

/** A delivered track on the project page: which version went out, and for which approved one. */
export type DeliveredItem = { versionNumber: number; approvedVersion: number | null };

/** "Delivered v3" and, when it stood for another approved version, "for approved v2". */
export function deliveredLabel(item: DeliveredItem): { tag: string; note: string | null } {
  return {
    tag: `Delivered v${item.versionNumber}`,
    note:
      item.approvedVersion !== null && item.approvedVersion !== item.versionNumber ? `for approved v${item.approvedVersion}` : null,
  };
}

/** "v3 is newer than delivered v2. Release again to send it.": the track's newest version, when it's newer. Null otherwise. */
export function newerThanDelivered(item: DeliveredItem, newest: { version_number: number } | null): number | null {
  return newest && newest.version_number > item.versionNumber ? newest.version_number : null;
}

/**
 * Whether to ask "Deliver vN instead of approved vM?" under a track (#103, mockup): its current version is the newest,
 * isn't approved, isn't marked, has no review yet, and an older version is approved. Null, or the two numbers.
 */
export function renderQuestion(
  versions: readonly (DeliveryVersion & { reviewed: boolean })[],
  currentId: string | null,
  approvedVersion: number | null,
): { versionId: string; forVersionId: string; version: number; forVersion: number } | null {
  const current = versions.find((v) => v.id === currentId);
  const approved = byNumber(versions, approvedVersion);
  if (!current || !approved || current.id === approved.id) return null;
  if (current.delivers_for_version_id !== null || current.reviewed) return null;
  if (versions.some((v) => v.version_number > current.version_number)) return null;
  if (approved.version_number > current.version_number) return null;
  return { versionId: current.id, forVersionId: approved.id, version: current.version_number, forVersion: approved.version_number };
}
