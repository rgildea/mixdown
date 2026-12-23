// Dropping files on a project page or a Projects-page row (#329, mockup A): what each target says while files are
// dragged over it. Pure, so every case has a unit test (unit/drop-rules.spec.ts). `count` is null where the browser
// doesn't give the number of files during a drag (then a refusal only comes on drop).

/** The `data-file-drop` value of a track's row in the sheet (#329) and of its player (#769): a drop on either is its next version. */
export const rowTarget = (trackId: string) => `track:${trackId}`;
export const playerTarget = (trackId: string) => `player:${trackId}`;

/** The track whose row or player a drop target is, or null (the page itself, or no target). */
export function targetTrackId(target: string | null): string | null {
  return target?.match(/^(?:track|player):(.+)$/)?.[1] ?? null;
}

/** A drop on a track (its row or its player): its next version, or refused (several files, or the track is already uploading). */
export type RowDrop = { kind: "over"; label: string; next: number } | { kind: "refused"; label: string; reason: "several" | "busy" };

/** What a drop on a track would do: "Drop for v3", or refused with "One file per version" / "Uploading". */
export function rowDropState({ count, busy, nextVersion }: { count: number | null; busy: boolean; nextVersion: number }): RowDrop {
  if (busy) return { kind: "refused", label: "Uploading", reason: "busy" };
  if (count !== null && count > 1) return { kind: "refused", label: "One file per version", reason: "several" };
  return { kind: "over", label: `Drop for v${nextVersion}`, next: nextVersion };
}

/** "3 new tracks", "1 new track", or "new tracks" when the count isn't known. */
export function newTracksLabel(count: number | null): string {
  return count === null ? "new tracks" : `${count} new ${count === 1 ? "track" : "tracks"}`;
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The badge by the pointer on a project page: "3 new tracks", "v3 of Overpass", or why the track refuses the drop. */
export function dropBadge(count: number | null, row: { title: string; state: RowDrop } | null): string {
  if (!row) return capital(newTracksLabel(count));
  const { title, state } = row;
  if (state.kind === "over") return `v${state.next} of ${title}`;
  return state.reason === "busy" ? `${title} is uploading` : "One file per version";
}

/** The message when several files are dropped on one track anyway: nothing is uploaded. */
export function refusedMessage(title: string, count: number): string {
  return `One file per version. Drop a single file on ${title}, or drop these ${count} at the top of the page to add them as new tracks.`;
}

/** A Projects-page row's label while files are dragged over it: "Add 4 tracks", "Add 1 track", or "Add tracks". */
export function addTracksLabel(count: number | null): string {
  return count === null ? "Add tracks" : `Add ${count} ${count === 1 ? "track" : "tracks"}`;
}

/** The badge by the pointer over a Projects-page row: "4 new tracks in Harbour lights". */
export function projectRowBadge(count: number | null, title: string): string {
  return `${capital(newTracksLabel(count))} in ${title}`;
}

// Cancelling uploads of tracks added from dropped files (#344, mockup A).

/** New tracks from dropped files that aren't uploaded yet, by what they're doing now. */
export type PendingNew = { uploading: number; waiting: number; failed: number };

/**
 * The line above the track sheet while dropped files go up: "Adding 12 tracks · 1 uploading, 11 waiting" (", 1 failed"
 * when one did), or null once none is uploading or waiting (a failed row has its own Try again and Remove track).
 */
export function pendingLine({ uploading, waiting, failed }: PendingNew): { lead: string; rest: string } | null {
  if (uploading + waiting === 0) return null;
  const total = uploading + waiting + failed;
  const parts = [uploading > 0 && `${uploading} uploading`, waiting > 0 && `${waiting} waiting`, failed > 0 && `${failed} failed`];
  return { lead: `Adding ${total} ${total === 1 ? "track" : "tracks"}`, rest: parts.filter(Boolean).join(", ") };
}

/** The note after Cancel all: how many were cancelled, and how many tracks couldn't be removed (they stay, no mix). */
export function cancelledNotice(cancelled: number, notRemoved: number): { text: string; tone: "quiet" | "danger" } {
  const what = `${cancelled} ${cancelled === 1 ? "upload" : "uploads"}`;
  if (notRemoved === 0) return { text: `Cancelled ${what} and removed ${cancelled === 1 ? "its track" : "their tracks"}.`, tone: "quiet" };
  const kept = `${notRemoved} ${notRemoved === 1 ? "track" : "tracks"}`;
  return { text: `Cancelled ${what}, but couldn't remove ${kept}: ${notRemoved === 1 ? "it stays" : "they stay"} with no mix. Delete ${notRemoved === 1 ? "it" : "them"} from the ⋯ menu.`, tone: "danger" };
}

// Leaving a page while uploads run (#355): a client-side link never fires `beforeunload`, so `useUnloadWarning` asks
// with the browser's own confirm before a link takes the engineer away from the uploads.

/** The confirm before an in-app link leaves running or waiting uploads behind (#355). */
export const LEAVE_UPLOADS_MESSAGE = "Uploads are still running. Leave this page? Tracks that haven't finished uploading will have no mix yet.";

/** The confirm before a link leaves New project while it's making the project and its tracks (#355). */
export const LEAVE_SAVING_MESSAGE = "The project is still being created. Leave this page? It may be left half made.";

/**
 * Whether a link to the path `to` leaves the uploads held by the page at `keepWithin` (a path; its sub-paths keep them
 * too, as a project's tracks share its layout). Same path (a ?track= or #hash link) stays.
 */
export function leavesUploads(to: string, keepWithin: string): boolean {
  const base = keepWithin.replace(/\/+$/, "");
  return !(to.replace(/\/+$/, "") === base || to.startsWith(`${base}/`));
}
