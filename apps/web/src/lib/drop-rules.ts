// Dropping files on a project page or a Projects-page row (#329, mockup A): what each target says while files are
// dragged over it. Pure, so every case has a unit test (unit/drop-rules.spec.ts). `count` is null where the browser
// doesn't give the number of files during a drag (then a refusal only comes on drop).

/** A drop on a track row: its next version, or refused (several files, or the track is already uploading). */
export type RowDrop = { kind: "over"; label: string; next: number } | { kind: "refused"; label: string; reason: "several" | "busy" };

/** What a drop on a track row would do: "Drop for v3", or refused with "One file per version" / "Uploading". */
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

/** The badge by the pointer on a project page: "3 new tracks", "v3 of Overpass", or why a row refuses the drop. */
export function dropBadge(count: number | null, row: { title: string; state: RowDrop } | null): string {
  if (!row) return capital(newTracksLabel(count));
  const { title, state } = row;
  if (state.kind === "over") return `v${state.next} of ${title}`;
  return state.reason === "busy" ? `${title} is uploading` : "One file per version";
}

/** The message when several files are dropped on one track row anyway: nothing is uploaded. */
export function refusedMessage(title: string, count: number): string {
  return `One file per version. Drop a single file on ${title}, or drop these ${count} beside the track list to add them as new tracks.`;
}

/** A Projects-page row's label while files are dragged over it: "Add 4 tracks", "Add 1 track", or "Add tracks". */
export function addTracksLabel(count: number | null): string {
  return count === null ? "Add tracks" : `Add ${count} ${count === 1 ? "track" : "tracks"}`;
}

/** The badge by the pointer over a Projects-page row: "4 new tracks in Harbour lights". */
export function projectRowBadge(count: number | null, title: string): string {
  return `${capital(newTracksLabel(count))} in ${title}`;
}
