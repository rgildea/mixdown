"use client";

import { createContext, useContext, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button, ErrorText } from "@/components/ui";
import { AddFilesField, DialogActions, FilesDialog, makingStep } from "@/components/add-files";
import { BusyActions, type BusyStep } from "@/components/busy-block";
import { DropFeedback, filesLabel, useFileDrop } from "@/components/file-drop";
import { rowTitle, useFileRows } from "@/components/track-file-list";
import { moveItem, trackHref, trackNumber } from "@/lib/project-rules";
import { addFiles, badTitleMessage } from "@/lib/track-file-rules";
import { here, useUploadQueue } from "../track-uploads";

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
 * the end). "Add N tracks" hands them to the upload queue (#351), which makes them at the end and uploads them up to 3 at a
 * time, with progress in their rows, as a drop on the page does. The dialog shows the busy block (#812) until the page has
 * opened the first new track, whose player slot shows its upload (S1). If one can't be made, it closes and the page's
 * note says why.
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
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState<{ n: number; files: File[] } | null>(null);
  const openings = useRef(0);
  const open: OpenAddTracks = (files = []) => setOpened({ n: ++openings.current, files });
  const close = () => setOpened(null);
  return (
    <AddTracksContext.Provider value={open}>
      {children}
      <FilesDialog open={opened !== null} title="Add tracks" meta={title} busy={busy} onClose={close}>
        {opened && <AddTracksForm key={opened.n} projectId={projectId} trackCount={trackCount} initial={opened.files} onBusy={setBusy} onClose={close} />}
      </FilesDialog>
    </AddTracksContext.Provider>
  );
}

/** The header's Add track. */
export function AddTracksButton() {
  const open = useAddTracks();
  return <Button onClick={() => open()}>Add track</Button>;
}

function AddTracksForm({
  projectId,
  trackCount,
  initial,
  onBusy,
  onClose,
}: {
  projectId: string;
  trackCount: number;
  initial: File[];
  onBusy: (busy: boolean) => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const uploads = useUploadQueue();
  const { rows, rowsRef, setRows, checking, leftOut, check, update, remove } = useFileRows();
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<BusyStep | null>(null);
  const busy = step !== null;
  useEffect(() => {
    onBusy(busy);
    return () => onBusy(false); // the form goes as the dialog closes
  }, [busy, onBusy]);
  // Going to the first new track lasts until it has painted; the dialog closes then (#812).
  const [going, go] = useTransition();
  const made = useRef(false);
  useEffect(() => {
    if (made.current && !going) onClose();
  }, [going, onClose]);
  const drag = useFileDrop({ enabled: !busy, modal: true, onDrop: (files) => void add(files) });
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

  async function onSubmit(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (checking || busy) return;
    const list = rowsRef.current;
    const titles = list.map((r) => rowTitle(r).trim());
    const bad = badTitleMessage(titles, trackCount);
    if (bad) return setError(bad);
    setError(null);
    setStep(makingStep(1, list.length));
    // Only if the engineer is still where they were (Back works behind the dialog, and making them can take seconds;
    // the queue's own navigation checks the same).
    const from = here();
    const { trackIds } = await uploads.addTracks(
      projectId,
      list.map((r, i) => ({ file: r.file, title: titles[i] })),
      { onMaking: (i) => setStep(makingStep(i + 1, list.length)) },
    );
    if (trackIds.length === 0 || here() !== from) return onClose();
    go(() => {
      made.current = true;
      router.push(trackHref(projectId, trackIds[0]), { scroll: false });
    });
  }

  const n = rows.length;
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <DropFeedback drag={drag} badge={drag && filesLabel(drag.count) ? `Add ${filesLabel(drag.count)}` : "Add files"} />
      <AddFilesField
        rows={rows}
        first={trackCount}
        busy={busy}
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
      <BusyActions step={step}>
        <DialogActions>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={checking || n === 0}>
            {n === 1 ? "Add 1 track" : n === 0 ? "Add tracks" : `Add ${n} tracks`}
          </Button>
        </DialogActions>
      </BusyActions>
    </form>
  );
}
