import "client-only";

import { useRef, useState } from "react";
import { Button, ErrorText } from "@/components/ui";
import { AddFilesField, DialogActions, FilesDialog } from "@/components/add-files";
import { DropFeedback, useFileDrop } from "@/components/file-drop";
import { useFileRows } from "@/components/track-file-list";
import { dropBadge, rowDropState } from "@/lib/drop-rules";
import type { DropTrack } from "./project-drop";
import { RenderChoices, type RenderPick } from "./render-ask";

/**
 * Upload vN / Upload mix (#769): the add-files dialog New project and Add tracks use (#534), with one file: pick or drop
 * it, see its name, size and tags, then upload. On a track whose current version is approved, the #585 question (deliver
 * this file, or send it for review) shows once the file is in. `onUpload` gets the approved version the file stands in
 * for, if that's the answer; the upload then runs where the track shows it. Stays mounted while closed (`track` null), so
 * closing gives focus back to the button that opened it.
 */
export function VersionDialog({ opening, track, ...props }: { /** Counts openings: each starts empty. */ opening: number; track: DropTrack | null } & Omit<FormProps, "track">) {
  return (
    <FilesDialog open={track !== null} title={track ? `${uploadLabel(props.next)} of ${track.title}` : ""} busy={false} onClose={props.onClose}>
      {track && <VersionForm key={opening} track={track} {...props} />}
    </FilesDialog>
  );
}

const uploadLabel = (next: number) => (next === 1 ? "Upload mix" : `Upload v${next}`);

type FormProps = {
  track: DropTrack;
  /** The version the file becomes. */
  next: number;
  /** Another file is already going up to the track (dropped just before this opened). */
  busy: boolean;
  onClose: () => void;
  onUpload: (file: File, deliversFor?: string) => void;
};

function VersionForm({ track, next, busy, onClose, onUpload }: FormProps) {
  const { rows, setRows, checking, leftOut, check, remove } = useFileRows();
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<RenderPick>("render");
  /** Counts picks, so a slow check of an earlier file never replaces a later one (#24). */
  const picks = useRef(0);
  const drag = useFileDrop({ enabled: true, modal: true, onDrop: (files) => void add(files) });
  const drop = drag && rowDropState({ count: drag.count, busy, nextVersion: next });
  const file = rows[0]?.file;
  const approved = track.renderAsk ?? null;

  async function add(files: File[]) {
    if (files.length > 1) return setError("One file per version. Drop a single file.");
    setError(null);
    const pick = ++picks.current;
    const fresh = await check(files);
    if (pick === picks.current && fresh.length > 0) setRows(fresh);
  }

  function onSubmit(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!file || checking || busy) return;
    onClose();
    onUpload(file, approved && answer === "render" ? approved.versionId : undefined);
  }

  const becomes =
    next === 1 ? "Your client hears it as soon as it finishes." : `It becomes v${next}, the current version, as soon as it finishes.`;
  return (
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <DropFeedback drag={drag} refused={drop?.kind === "refused"} badge={drop ? dropBadge(drag.count, { title: track.title, state: drop }) : ""} />
        <AddFilesField
          one
          rows={rows}
          busy={false}
          emptyHint={approved ? `v${approved.version} is approved: once you choose a file, say if it's to deliver or a new mix for review.` : becomes}
          singleHint={approved ? undefined : becomes}
          dragging={drop?.kind === "over"}
          checking={checking}
          leftOut={leftOut}
          onAdd={(files) => void add(files)}
          onRemove={remove}
        />
        {file && approved && (
          <RenderChoices fileName={file.name} approved={approved} delivered={track.delivered ?? false} pick={answer} setPick={setAnswer} />
        )}
        {error && <ErrorText>{error}</ErrorText>}
        {busy && <ErrorText>{track.title} is still uploading another file. Wait until it&apos;s done.</ErrorText>}
        <DialogActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!file || checking || busy}>
            {uploadLabel(next)}
          </Button>
        </DialogActions>
      </form>
  );
}
