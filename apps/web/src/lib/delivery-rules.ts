// Release files (#103, ADR 0025): the rules the release page, the project page and the delivery actions share. Pure, so
// every case has a unit test; the database (release_delivery, the delete triggers) is the real rule.

import { isUuid } from "./comment-rules";
import { formatSize } from "./delivery-file-rules";
import type { StoredFileInfo } from "./file-info-rules";
import type { TrackStatus } from "./review-rules";

/** The error code of a delete the active delivery refuses (the `*_refuse_delivered_delete` triggers). */
export const DELIVERED_DELETE = "MX423";
export const DELIVERED_DELETE_MESSAGE = "The released delivery lists this. Withdraw or replace the delivery first.";

export type Payment = "free" | "required";

/** A version as the release page needs it, with its file details (#946). */
export type DeliveryVersion = StoredFileInfo & {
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

/**
 * Whether a delivered track's status says no more than "Delivered vN" (#584, finding 5 of #541): no "for approved vM",
 * no changes asked, no newer version in review. A single's status then repeats the header's Delivered tag (#696), so it goes;
 * an album's cells keep it (one per track is information).
 */
export function deliveredOnly(item: DeliveredItem, status: TrackStatus): boolean {
  if (deliveredLabel(item).note !== null || status.kind === "changes") return false;
  return !(status.kind === "review" && status.currentVersion !== null && status.currentVersion !== item.versionNumber);
}

/** How the delivery pages name the client (#584): the name in the studio's notes, else "your client". */
export function clientWords(name: string | null): { name: string; Name: string; possessive: string } {
  const n = name?.trim() || null;
  if (!n) return { name: "your client", Name: "Your client", possessive: "your client's" };
  return { name: n, Name: n, possessive: `${n}'s` };
}

/** "v3 is newer than delivered v2. Release again to send it.": the track's newest version, when it's newer. Null otherwise. */
export function newerThanDelivered(item: DeliveredItem, newest: { version_number: number } | null): number | null {
  return newest && newest.version_number > item.versionNumber ? newest.version_number : null;
}

/** What Upload vN asks first on an approved track (#585): the approved version, and who approved it. */
export type RenderAsk = { versionId: string; version: number; by: string };

/**
 * Whether Upload vN asks before it uploads "the file to deliver instead of vM, or a new mix for review?" (#585, flow
 * review #541 finding 1): when the track's current version is the approved one. A new mix of a track already back in
 * review, or never approved, just uploads. From the track's project_review_status row; null when it doesn't ask.
 */
export function renderAsk(
  row:
    | { current_version_id: string | null; current_version_number: number | null; approved_version_number: number | null; approved_by: string | null }
    | undefined,
): RenderAsk | null {
  if (!row?.current_version_id || row.current_version_number === null || !row.approved_by) return null;
  if (row.approved_version_number !== row.current_version_number) return null;
  return { versionId: row.current_version_id, version: row.current_version_number, by: row.approved_by };
}

// ---------------------------------------------------------------------------------------------------------------------
// The client's Files card on the review link (#359, mockup approved by RG 2026-12-05 in PR #545)

/** One row of `client_delivery`: an item, or a withdrawn delivery's one row with no item. */
export type ClientDeliveryRow = {
  state: string;
  released_at: string;
  withdrawn_at: string | null;
  item_id: string | null;
  item_position: number | null;
  /** `version` (a track) or `file` (an extra file, #358). */
  kind: string | null;
  title: string | null;
  file_name: string | null;
  size_bytes: number | null;
  is_approved_file: boolean | null;
  /** A track item's delivered version (#583); null for an extra file. Optional: older rows in tests have none. */
  version_id?: string | null;
  delivery_id: string;
  /** When a client said they've paid (#728), while the files wait for payment. */
  payment_claimed_at: string | null;
};

/** A file on the card. */
export type ClientFile = {
  id: string;
  position: number;
  title: string;
  fileName: string;
  sizeBytes: number;
  extra: boolean;
  /** The delivered version of a track (#583); null for an extra file. */
  versionId: string | null;
};

/** What the Files card shows: nothing before release; the files (downloadable, or locked until paid); or withdrawn. */
export type ClientFiles =
  | { state: "none" }
  | { state: "withdrawn"; withdrawnAt: string }
  | {
      state: "released" | "locked";
      deliveryId: string;
      releasedAt: string;
      /** When a client said they've paid (#728); only while locked. */
      claimedAt: string | null;
      files: ClientFile[];
      totalBytes: number;
      checksumsOnRecord: boolean;
    };

/**
 * The card from `client_delivery`'s rows. Files in delivery order (tracks, then extra files, #358); the "checksum is on
 * the approval record" line only when every track's file is the approved one (a delivery render or an unapproved
 * version has a hash the record doesn't show). Extra files are never on the record, so they don't count either way.
 * Anything unexpected (an unknown state, a released delivery with no files) shows nothing, like before release.
 */
export function clientFiles(rows: readonly ClientDeliveryRow[]): ClientFiles {
  const first = rows[0];
  if (!first) return { state: "none" };
  if (first.state === "withdrawn") return first.withdrawn_at ? { state: "withdrawn", withdrawnAt: first.withdrawn_at } : { state: "none" };
  if (first.state !== "released" && first.state !== "locked") return { state: "none" };
  const files = rows
    .flatMap((r) =>
      r.item_id && r.item_position !== null && r.file_name !== null && r.size_bytes !== null
        ? [
            {
              id: r.item_id,
              position: r.item_position,
              title: r.title ?? r.file_name,
              fileName: r.file_name,
              sizeBytes: r.size_bytes,
              extra: r.kind === "file",
              versionId: r.version_id ?? null,
            },
          ]
        : [],
    )
    .sort((a, b) => a.position - b.position);
  if (files.length === 0) return { state: "none" };
  return {
    state: first.state,
    deliveryId: first.delivery_id,
    releasedAt: first.released_at,
    claimedAt: first.payment_claimed_at,
    files,
    totalBytes: files.reduce((n, f) => n + f.sizeBytes, 0),
    checksumsOnRecord: rows.some((r) => r.kind !== "file") && rows.every((r) => r.kind === "file" || r.is_approved_file === true),
  };
}

/**
 * Does the delivery list this version (#583)? Then the Files card has it, and the player's own Download goes (one way to
 * download, flow review #541 finding 8). Only while released or locked; before release or once withdrawn, never. A
 * version the delivery doesn't list (uploaded after the release, on an Open project) keeps the player's Download.
 */
export function isDelivered(files: ClientFiles, versionId: string | null | undefined): boolean {
  if (!versionId || (files.state !== "released" && files.state !== "locked")) return false;
  return files.files.some((f) => f.versionId === versionId);
}

/** "5 tracks and 2 extra files, 30 MB" (#583, the Files card's line under its heading). */
export function filesSummary(files: readonly Pick<ClientFile, "extra" | "sizeBytes">[]): string {
  const tracks = files.filter((f) => !f.extra).length;
  const extras = files.length - tracks;
  const parts = [
    tracks > 0 && `${tracks} ${tracks === 1 ? "track" : "tracks"}`,
    extras > 0 && `${extras} ${tracks > 0 ? "extra " : ""}${extras === 1 ? "file" : "files"}`,
  ].filter(Boolean);
  return `${parts.join(" and ")}, ${formatSize(files.reduce((n, f) => n + f.sizeBytes, 0))}`;
}

/** "7 files (30 MB)" (#583: the locked card and the link's landing). */
export function filesCount(files: readonly Pick<ClientFile, "sizeBytes">[]): string {
  const n = files.length;
  return `${n} ${n === 1 ? "file" : "files"} (${formatSize(files.reduce((t, f) => t + f.sizeBytes, 0))})`;
}

/** `download_delivery_item`'s refusals: the delivery was withdrawn or replaced, or payment is still required. */
export const DELIVERY_GONE = "MX410";
export const DELIVERY_UNPAID = "MX402";

/** The download route's answer to a refusal, by error code: 404 for no access (as for any file), else 409 and why. */
export function downloadRefusal(code: string | undefined): { status: number; error: string } {
  if (code === DELIVERY_GONE) return { status: 409, error: "These files are no longer available. Reload the page." };
  if (code === DELIVERY_UNPAID) return { status: 409, error: "These files unlock once the studio marks your payment as received." };
  if (code === "42501") return { status: 404, error: "Not found." };
  return { status: 500, error: "Couldn't get the file. Try again." };
}

/** An opted-in address as the Released panel shows it (#456, mockup 456-released): its first character, "…@…". */
export function maskAddress(email: string): string {
  return `${[...email.trim()][0] ?? ""}…@…`;
}

/**
 * When the last files email for a delivery was queued (#593, ADR 0014 point 12): at release, or at Mark paid once the
 * studio marked it paid after the release (a re-release of a paid delivery starts paid, with the earlier `paid_at`:
 * its email went at release). Only addresses opted in by then got it: one added later gets nothing for this delivery.
 */
export function filesEmailMoment(delivery: { released_at: string; paid_at: string | null }): { at: string; paid: boolean } {
  return delivery.paid_at && Date.parse(delivery.paid_at) > Date.parse(delivery.released_at)
    ? { at: delivery.paid_at, paid: true }
    : { at: delivery.released_at, paid: false };
}

/**
 * The Released panel's line (#584's panel, #456's email line, approved mockup 456-released): where the files are, and
 * who Mixdown emails about them. `addresses` are those opted in on the live link by the email's moment
 * (`filesEmailMoment`), one per address (a client on two devices is one). Timeless ("about 10 minutes after release",
 * or after the mark once `paid`, #593), so it stays true after the email goes; none while the project is `archived`. `masked` goes between `before` and
 * `after` (in mono on screen); empty when nobody asked.
 */
export function releasedLine(
  client: { name: string; possessive: string },
  locked: boolean,
  addresses: string[],
  paid = false,
  archived = false,
): { before: string; masked: string[]; after: string } {
  const where = locked
    ? `The files are on ${client.possessive} review link, locked until you mark the delivery paid.`
    : `The files are on ${client.possessive} review link now.`;
  // Claim drops a files email of an archived project (#593), so the line promises none.
  if (archived) return { before: `${where} Mixdown doesn't email about an archived project, so tell ${client.name} yourself.`, masked: [], after: "" };
  const n = addresses.length;
  if (n === 0) return { before: `${where} Nobody asked for emails, so tell ${client.name} yourself.`, masked: [], after: "" };
  return {
    before: `${where} Mixdown emails the ${n} ${n === 1 ? "address" : "addresses"} that asked (`,
    masked: addresses.map(maskAddress),
    after: locked
      ? ") that they're ready once paid, and again when you mark it paid."
      : `) about 10 minutes after ${paid ? "you marked it paid" : "release"}; tell anyone else yourself.`,
  };
}

/** The line as one string: `releasedLine` joined. */
export const releasedText = (l: ReturnType<typeof releasedLine>) => `${l.before}${l.masked.join(", ")}${l.after}`;
