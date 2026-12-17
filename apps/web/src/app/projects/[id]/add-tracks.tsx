"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button, ErrorText } from "@/components/ui";
import { AddFilesField, DialogActions, FilesDialog } from "@/components/add-files";
import { DropFeedback, filesLabel, useFileDrop } from "@/components/file-drop";
import { rowTitle, useFileRows } from "@/components/track-file-list";
import { moveItem, trackHref, trackNumber } from "@/lib/project-rules";
import { addFiles, badTitleMessage } from "@/lib/track-file-rules";
import { useUploadQueue } from "../track-uploads";

/** Opens Add tracks, with files when they were picked from an empty project's Choose files. */
type OpenAddTracks = (files?: File[]) => void;
const AddTracksContext = createContext<OpenAddTracks | null>(null);

/** Opens the Add tracks dialog: only inside `AddTracksProvider` (the project page). */
export function useAddTracks(): OpenAddTracks {
  const open = useContext(AddTracksContext);
  if (!open) throw new Error("useAddTracks needs <AddTracksProvider> (the project page)");
  return open;
}

/**
 * Add track on the project page (#534; a page of its own before, #199, #329): a dialog with the one "add files" part New
 * project has (review finding S2), so one file or several go the same way. The header's Add track opens it empty; an
 * empty project's Choose files opens it with the picked files. The files are listed as New project lists them (#328,
 * #253), numbered after the project's last track, in file-name order (a track number tag doesn't order them: they go at
 * the end). "Add N tracks" closes it and hands them to the upload queue (#351), which makes them at the end and uploads
 * them up to 3 at a time, with progress in their rows, as a drop on the page does; the page then opens the first new
 * track, whose player slot shows its upload (S1).
 */
export function AddTracksProvider({
  projectId,
  title,
  trackCount,
  children,
}: {
  projectId: string;
  /** The project's title and artist, under the dialog's heading. */
  title: string;
  trackCount: number;
  children: ReactNode;
}) {
  const [opened, setOpened] = useState<{ n: number; files: File[] } | null>(null);
  const openings = useRef(0);
  const open: OpenAddTracks = (files = []) => setOpened({ n: ++openings.current, files });
  const close = () => setOpened(null);
  return (
    <AddTracksContext.Provider value={open}>
      {children}
      <FilesDialog open={opened !== null} title="Add tracks" meta={title} busy={false} onClose={close}>
        {opened && <AddTracksForm key={opened.n} projectId={projectId} trackCount={trackCount} initial={opened.files} onClose={close} />}
      </FilesDialog>
    </AddTracksContext.Provider>
  );
}

/** Where the engineer is: page, selected track and anything else in the query. */
const here = () => window.location.pathname + window.location.search;

/** The header's Add track. */
export function AddTracksButton() {
  const open = useAddTracks();
  return <Button onClick={() => open()}>Add track</Button>;
}

function AddTracksForm({
  projectId,
  trackCount,
  initial,
  onClose,
}: {
  projectId: string;
  trackCount: number;
  initial: File[];
  onClose: () => void;
}) {
  const router = useRouter();
  const uploads = useUploadQueue();
  const { rows, rowsRef, setRows, checking, leftOut, check, update, remove } = useFileRows();
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);
  const drag = useFileDrop({ enabled: true, modal: true, onDrop: (files) => void add(files) });
  const arrived = useRef(false);
  useEffect(() => {
    if (arrived.current) return; // a second mount in development adds nothing new
    arrived.current = true;
    if (initial.length > 0) queueMicrotask(() => void add(initial));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival; `add` works from refs
  }, []);

  async function add(files: File[]) {
    const fresh = await check(files);
    if (fresh.length > 0) setRows(addFiles(rowsRef.current, fresh));
  }

  function onSubmit(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (checking || started.current) return;
    const list = rowsRef.current;
    const titles = list.map((r) => rowTitle(r).trim());
    const bad = badTitleMessage(titles, trackCount);
    if (bad) return setError(bad);
    started.current = true;
    onClose();
    // The page shows them being made, then opens the first, with its upload in the player slot: but only if the
    // engineer is still where they were (making them can take seconds; the queue's own navigation checks the same).
    const from = here();
    void uploads
      .addTracks(
        projectId,
        list.map((r, i) => ({ file: r.file, title: titles[i] })),
      )
      .then(
        (made) =>
          made.trackIds.length > 0 && here() === from && router.push(trackHref(projectId, made.trackIds[0]), { scroll: false }),
      );
  }

  const n = rows.length;
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <DropFeedback drag={drag} badge={drag && filesLabel(drag.count) ? `Add ${filesLabel(drag.count)}` : "Add files"} />
      <AddFilesField
        rows={rows}
        first={trackCount}
        busy={false}
        legend={`${n} ${n === 1 ? "file" : "files"}${trackCount > 0 ? `, added after track ${trackNumber(trackCount - 1)}` : ""}`}
        hint={null}
        emptyHint={`Each file becomes a track at the end${trackCount > 0 ? `, from track ${trackNumber(trackCount)}` : ""}, and starts uploading.`}
        dragging={drag !== null}
        checking={checking}
        leftOut={leftOut}
        onAdd={(files) => void add(files)}
        onMove={(from, to) => setRows(moveItem(rowsRef.current, from, to))}
        onChange={update}
        onRemove={remove}
      />
      {error && <ErrorText>{error}</ErrorText>}
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={checking || n === 0}>
          {n === 1 ? "Add 1 track" : n === 0 ? "Add tracks" : `Add ${n} tracks`}
        </Button>
      </DialogActions>
    </form>
  );
}
