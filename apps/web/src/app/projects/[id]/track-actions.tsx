"use client";

import { useRef, type ReactNode } from "react";
import { Button, ErrorText, Menu, type MenuItem } from "@/components/ui";
import { UploadStatus, isBusy } from "@/components/version-upload";
import { DeleteTrackDialog, type DeleteTrackHandle } from "./delete-track";
import { WithdrawApprovalDialog, type WithdrawApprovalHandle } from "./withdraw-approval";
import { RenameTrackDialog, type RenameTrackHandle } from "./rename-track";
import { useOpenManageVersions } from "@/components/manage-versions-context";
import { useTrackUpload } from "../track-uploads";
import { UploadIcon } from "@/components/upload-icon";
import { PlayerDropEdge, useOpenUpload } from "./project-drop";
import { playerTarget } from "@/lib/drop-rules";

export type TrackActionsProps = {
  projectId: string;
  trackId: string;
  title: string;
  /** The version the next upload becomes: 1 when the track has no mix yet. */
  nextVersion: number;
  versionCount: number;
  commentCount: number;
  /** Live approvals of the current version, to withdraw one at the client's request (#178). */
  approvals?: { id: string; name: string }[];
  /** A single with no heading row (#466): Rename is in its ⋯ menu, since there's no pencil. */
  rename?: boolean;
};

/**
 * A track's actions on the studio's project page (#246, mockup A): "Upload vN" (or "Upload mix" for a track with none
 * yet), a ⋯ menu (Upload, Rename and Move up / Move down (a sheet row's, #464, #699), Manage versions (#138), Withdraw an approval (#178), Delete track), and the upload's progress. Upload opens the
 * add-files dialog with one file (#769, `VersionDialog`); its upload starts at once, or waits its
 * turn while 3 others upload (#365's shared queue); the number is claimed by the server (#113). When it's saved, the
 * page opens that track on its new version.
 * Returns the pieces so the track sheet's row and a single's player header can place them.
 */
export function useTrackActions({
  projectId,
  trackId,
  title,
  nextVersion,
  versionCount,
  commentCount,
  approvals = [],
  rename = false,
}: TrackActionsProps,
  /**
   * A track sheet row's own items, not props (the page passes none): "Rename…" (#464; the row has no pencil) and Move up /
   * Move down (#699).
   */
  row?: { rename: () => void; moves: MenuItem[] },
) {
  // The upload itself lives in the project layout (track-uploads.tsx): this row remounts with the player.
  const { phase, file, deliversFor, floor, queued, fileName, removing, arriving, send, cancel, stop } = useTrackUpload(trackId, nextVersion);
  // Waiting its turn in the shared queue (#338, #365) counts as busy: its upload is already on the way.
  const busy = isBusy(phase) || queued === true;
  const deleteRef = useRef<DeleteTrackHandle>(null);
  const withdrawRef = useRef<WithdrawApprovalHandle>(null);
  const renameRef = useRef<RenameTrackHandle>(null);
  const openUpload = useOpenUpload();
  const openManageVersions = useOpenManageVersions();
  // After losing a race for v{n}, the button shows the number "Try again" will get; fresh data catches up with it.
  const next = Math.max(nextVersion, floor);
  const label = next === 1 ? "Upload mix" : `Upload v${next}`;

  const pick = () => openUpload(trackId);
  const retry = phase.name === "error" && phase.retryable && file;

  const uploadButton = (
    <Button size="sm" onClick={pick} disabled={busy} className="h-8 gap-1.5 px-3 text-xs" aria-label={`${label} of ${title}`}>
      <UploadIcon />
      {label}
    </Button>
  );

  // The track sheet's selected row (#621): the upload arrow alone, named for screen readers and on hover.
  const uploadIconButton = (
    <Button size="sm" onClick={pick} disabled={busy} className="h-8 w-8 px-0!" aria-label={`${label} of ${title}`} title={label}>
      <UploadIcon size={14} />
    </Button>
  );

  const menu = (
    <Menu
      label={`Actions for ${title}`}
      items={[
        { label: `${label}…`, onSelect: pick, disabled: busy },
        ...(rename ? [{ label: "Rename track…", onSelect: () => renameRef.current?.open() }] : []),
        ...(row ? [{ label: "Rename…", onSelect: row.rename }, ...row.moves] : []),
        // The dialog sits on the page, outside the player, so a delete that remounts the player keeps it open (#138).
        ...(versionCount > 1 && openManageVersions
          ? [{ label: "Manage versions…", onSelect: () => openManageVersions(trackId) }]
          : []),
        ...approvals.map((a) => ({ label: `Withdraw ${a.name}'s approval…`, onSelect: () => withdrawRef.current?.open(a) })),
        // Open during an upload too (#344): deleting stops it first.
        { label: "Delete track…", onSelect: () => deleteRef.current?.open(), danger: true, disabled: removing },
      ]}
    />
  );

  // Cancel (#344, mockup A): a new track from a dropped file goes with its upload ("Cancel", or "Remove track" once it
  // failed); an existing track's next version just stops ("Cancel upload"), except while it's being saved.
  // Once saved, there's nothing left to cancel (#950).
  const isNew = fileName !== undefined;
  const cancelLabel = removing || arriving
    ? null
    : isNew
      ? busy
        ? "Cancel"
        : phase.name === "error"
          ? "Remove track"
          : null
      : busy && phase.name !== "finishing"
        ? "Cancel upload"
        : null;
  const cancelButton = cancelLabel && (
    <Button variant="link" size="sm" className="text-xs" onClick={() => void cancel()} aria-label={`${cancelLabel}: ${title}`}>
      {cancelLabel}
    </Button>
  );

  const status: ReactNode =
    phase.name !== "idle" || queued || removing ? (
      <div className="@container flex flex-col gap-1.5" data-testid="track-upload-status">
        {/* A track made from a dropped file names it until it's uploaded (#329 mockup 329-progress). */}
        {fileName && <p className="truncate font-mono text-xs text-subtle">{fileName}</p>}
        {removing ? (
          <p className="text-sm text-subtle">Removing…</p>
        ) : queued && phase.name === "idle" ? (
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-subtle">Waiting</p>
            {cancelButton}
          </div>
        ) : (
          isBusy(phase) && (
            // Cancel at the end of the status's last line, as in mockup 344-a-uploading; under it when the cell is too
            // narrow for both (#617), so the status never shrinks to a word per line.
            <div className="flex flex-wrap items-end gap-x-3 gap-y-1">
              <div className="min-w-0 flex-1 basis-40">
                <UploadStatus phase={phase} compact />
              </div>
              {cancelButton}
            </div>
          )
        )}
        {phase.name === "error" && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <ErrorText>{phase.message}</ErrorText>
            {retry && (
              <Button variant="link" size="sm" onClick={() => send(projectId, file, next, title, deliversFor)}>
                Try again
              </Button>
            )}
            {cancelButton}
          </div>
        )}
      </div>
    ) : null;

  const hidden = (
    <>
      <WithdrawApprovalDialog ref={withdrawRef} title={title} />
      {rename && <RenameTrackDialog ref={renameRef} trackId={trackId} title={title} />}
      <DeleteTrackDialog
        ref={deleteRef}
        trackId={trackId}
        projectId={projectId}
        title={title}
        versionCount={versionCount}
        commentCount={commentCount}
        beforeDelete={busy ? stop : undefined}
      />
    </>
  );

  return { uploadButton, uploadIconButton, menu, status, hidden, busy, fileName, label, next };
}

/** A single's actions, in its player's header (#246): Upload and ⋯, with the upload's progress on its own line. */
export function TrackActionsBar(props: TrackActionsProps) {
  const { uploadButton, menu, status, hidden } = useTrackActions(props);
  return (
    <>
      <div className="flex items-center gap-1">
        {/* On a phone Upload is the ⋯ menu's first item (mockup 105-b), so the version picker keeps the row. */}
        <span className="max-sm:hidden">{uploadButton}</span>
        {menu}
      </div>
      {status && <div className="basis-full">{status}</div>}
      {hidden}
    </>
  );
}

/**
 * The player's slot for a track with no mix yet (#246). It holds the track's one Upload mix (#534, review finding S9:
 * its sheet row keeps only ⋯), on a phone too. While the first upload runs (a drop, Add tracks, New project), the slot
 * shows that upload, its file, progress and Cancel, never "No mix uploaded yet" (S1). A file dropped on it is the first mix (#769).
 */
export function NoMixSlot(props: TrackActionsProps) {
  const { uploadButton, menu, status, hidden, busy } = useTrackActions(props);
  return (
    <section
      aria-label="Mix"
      data-file-drop={playerTarget(props.trackId)}
      className="relative flex flex-col gap-3 rounded-card border border-dashed border-line-strong p-4"
    >
      <PlayerDropEdge trackId={props.trackId} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        {busy ? (
          <h2 className="font-medium">Uploading the first mix</h2>
        ) : (
          <div className="flex flex-col gap-1">
            <h2 className="font-medium">No mix uploaded yet</h2>
            <p className="text-sm text-subtle">Upload the first mix for {props.title}. Your client hears it as soon as it finishes.</p>
          </div>
        )}
        <div className="flex items-center gap-1">
          {!busy && uploadButton}
          {menu}
        </div>
      </div>
      {status}
      {hidden}
    </section>
  );
}
