"use client";

import { useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button, ErrorText, Menu } from "@/components/ui";
import { UploadStatus, useMixUpload } from "@/components/mix-upload";
import { ACCEPT_ATTR, checkUpload } from "@/lib/upload-rules";
import { trackHref } from "@/lib/project-rules";
import { DeleteTrackDialog, type DeleteTrackHandle } from "./delete-track";

export type TrackActionsProps = {
  projectId: string;
  songId: string;
  title: string;
  /** The version the next upload becomes: 1 when the track has no mix yet. */
  nextVersion: number;
  versionCount: number;
  commentCount: number;
};

const UploadIcon = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M8 12V3M4 7l4-4 4 4M3 14h10" />
  </svg>
);

/**
 * A track's actions on the studio's project page (#246, mockup A): "Upload vN" (or "Upload mix" for a track with none
 * yet), a ⋯ menu (Upload, Delete track), and the upload's progress. Picking a file starts the upload straight away
 * (#113's flow: the number is claimed by the server); when it's saved, the page opens that track on its new version.
 * Returns the pieces so the track sheet's row and a single's player header can place them.
 */
export function useTrackActions({ projectId, songId, title, nextVersion, versionCount, commentCount }: TrackActionsProps) {
  const router = useRouter();
  // After losing a race for v{n}, the button shows the number "Try again" will get. Counted here, not by refreshing the
  // page: a refresh would remount the player (keyed by its latest version) and this error with it.
  const [skipped, setSkipped] = useState(0);
  const { phase, setPhase, busy, upload } = useMixUpload({ onRestart: () => setSkipped((n) => n + 1) });
  const [file, setFile] = useState<File | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const deleteRef = useRef<DeleteTrackHandle>(null);
  const next = nextVersion + skipped;
  const label = next === 1 ? "Upload mix" : `Upload v${next}`;

  async function send(f: File) {
    setPickError(null);
    if (!(await upload(songId, f))) return;
    setFile(null);
    setSkipped(0);
    setPhase({ name: "idle" });
    // Open the track on its new current version: drop any ?v=N (#87), then re-render with fresh data.
    router.replace(trackHref(projectId, songId));
    router.refresh();
  }

  const pick = () => inputRef.current?.click();
  const retry = phase.name === "error" && phase.retryable && file;

  const uploadButton = (
    <Button size="sm" onClick={pick} disabled={busy} className="h-8 gap-1.5 px-3 text-xs" aria-label={`${label} of ${title}`}>
      <UploadIcon />
      {label}
    </Button>
  );

  const menu = (
    <Menu
      label={`Actions for ${title}`}
      items={[
        { label: `${label}…`, onSelect: pick, disabled: busy },
        { label: "Delete track…", onSelect: () => deleteRef.current?.open(), danger: true, disabled: busy },
      ]}
    />
  );

  const status: ReactNode =
    phase.name !== "idle" || pickError ? (
      <div className="flex flex-col gap-1.5" data-testid="track-upload-status">
        <UploadStatus phase={phase} />
        {pickError && <ErrorText>{pickError}</ErrorText>}
        {phase.name === "error" && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <ErrorText>{phase.message}</ErrorText>
            {retry && (
              <Button variant="link" size="sm" onClick={() => void send(file)}>
                Try again
              </Button>
            )}
          </div>
        )}
      </div>
    ) : null;

  const hidden = (
    <>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT_ATTR}
        className="sr-only"
        tabIndex={-1}
        aria-label={`Mix file for ${title}`}
        data-testid="track-upload-input"
        onChange={(e) => {
          const f = e.currentTarget.files?.[0] ?? null;
          e.currentTarget.value = ""; // the same file can be picked again after a failure
          if (!f) return;
          const check = checkUpload(f);
          if (!check.ok) {
            setPhase({ name: "idle" });
            setPickError(check.error);
            return;
          }
          setFile(f);
          void send(f);
        }}
      />
      <DeleteTrackDialog
        ref={deleteRef}
        songId={songId}
        projectId={projectId}
        title={title}
        versionCount={versionCount}
        commentCount={commentCount}
      />
    </>
  );

  return { uploadButton, menu, status, hidden, busy };
}

/** A single's actions, in its player's header (#246): Upload and ⋯, with the upload's progress on its own line. */
export function TrackActionsBar(props: TrackActionsProps) {
  const { uploadButton, menu, status, hidden } = useTrackActions(props);
  return (
    <>
      <div className="ml-auto flex items-center gap-1">
        {uploadButton}
        {menu}
      </div>
      {status && <div className="basis-full">{status}</div>}
      {hidden}
    </>
  );
}
