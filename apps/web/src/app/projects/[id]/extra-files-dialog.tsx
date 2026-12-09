"use client";

import { createContext, forwardRef, useContext, useId, useImperativeHandle, useRef, useState, type DragEvent, type ReactNode } from "react";
import { Button } from "@/components/ui";
import { FileIcon } from "@/components/file-icon";
import { useUploadQueue } from "@/app/projects/track-uploads";
import { addExtraFiles, ExtraFiles, type ListedFile } from "./delivery/extra-files";

export type ExtraFilesHandle = { open: () => void };

/**
 * Extra files… from the project's ⋯ menu, or the page's "3 extra files ready for release" line (#576, mockup A approved
 * in docs/specs/576-extras-before-release): the release form's Extra files list (#358) in a dialog, so stems, artwork
 * and paperwork go up while the mixes are still in review, before any release or between releases. Same list, caps,
 * retry and app-wide queue: closing the dialog doesn't stop an upload. With a delivery out each file says whether it
 * went out (Released) or waits (Next release). A drop anywhere on the dialog adds files here and goes no further: the
 * project page's own drop would add them as tracks.
 */
export const ExtraFilesDialog = forwardRef<
  ExtraFilesHandle,
  { projectId: string; projectTitle: string; listed: ListedFile[]; delivered: boolean }
>(function ExtraFilesDialog({ projectId, projectTitle, listed, delivered }, ref) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);
  const queue = useUploadQueue();
  const heading = useId();

  useImperativeHandle(ref, () => ({
    open() {
      setOpen(true);
      dialogRef.current?.showModal();
    },
  }));

  const close = () => dialogRef.current?.close();
  const carriesFiles = (e: DragEvent) => Array.from(e.dataTransfer.types).includes("Files");
  // Each drag event stops here, so the page's window-wide drop (new tracks, #329) never sees a drag over the dialog.
  const onDrag = (e: DragEvent, kind: "enter" | "over" | "leave" | "drop") => {
    if (!carriesFiles(e)) return;
    e.stopPropagation();
    if (kind !== "leave") e.preventDefault();
    if (kind === "over") e.dataTransfer.dropEffect = "copy";
    if (kind === "enter") depth.current++;
    if (kind === "leave") depth.current = Math.max(0, depth.current - 1);
    if (kind === "drop") {
      depth.current = 0;
      addExtraFiles(queue, projectId, listed, Array.from(e.dataTransfer.files));
    }
    setDragging(depth.current > 0);
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={heading}
      onClose={() => {
        setOpen(false);
        depth.current = 0;
        setDragging(false);
      }}
      onDragEnter={(e) => onDrag(e, "enter")}
      onDragOver={(e) => onDrag(e, "over")}
      onDragLeave={(e) => onDrag(e, "leave")}
      onDrop={(e) => onDrag(e, "drop")}
      className="m-auto w-[600px] max-w-[calc(100%-2rem)] rounded-card border border-line-strong bg-surface-raised p-5 text-foreground shadow-popover backdrop:bg-scrim max-sm:mb-0 max-sm:w-full max-sm:max-w-full max-sm:rounded-b-none"
    >
      <div className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-0.5">
            <h2 id={heading} className="text-heading font-semibold">
              Extra files
            </h2>
            <p className="text-sm text-subtle">
              Stems, artwork, PDFs or a DDP for {projectTitle}. Clients see them only once you release.
            </p>
          </div>
          <Button variant="subtle-link" aria-label="Close" onClick={close}>
            ✕
          </Button>
        </div>
        {/* Mounted while open: its rows follow the order files were added this visit (#584). */}
        {open && (
          <ExtraFiles
            projectId={projectId}
            listed={listed}
            disabled={false}
            inDialog={{
              note: delivered
                ? "Released files stay with the delivery; new ones go out when you release again"
                : "They go out with the next release",
              dragging,
            }}
          />
        )}
        <div className="flex items-center justify-between gap-3 border-t border-line pt-3">
          <p className="text-xs text-subtle">Uploads carry on if you close this.</p>
          <Button onClick={close}>Done</Button>
        </div>
      </div>
    </dialog>
  );
});

const OpenContext = createContext<(() => void) | null>(null);

/** Opens the project's Extra files dialog (#576): for the ⋯ menu's Extra files… and the page's waiting line. */
export function useOpenExtraFiles(): () => void {
  const open = useContext(OpenContext);
  if (!open) throw new Error("useOpenExtraFiles outside ExtraFilesProvider");
  return open;
}

/** The project page's one Extra files dialog, and what opens it, for the header it wraps (#576). */
export function ExtraFilesProvider({
  children,
  ...dialog
}: { children: ReactNode; projectId: string; projectTitle: string; listed: ListedFile[]; delivered: boolean }) {
  const ref = useRef<ExtraFilesHandle>(null);
  const [open] = useState(() => () => ref.current?.open());
  return (
    <OpenContext.Provider value={open}>
      {children}
      <ExtraFilesDialog ref={ref} {...dialog} />
    </OpenContext.Provider>
  );
}

/** "3 extra files ready for release · 2.4 GB" under the project's client line (#576): opens the dialog. */
export function ExtraFilesLine({ text }: { text: string }) {
  const open = useOpenExtraFiles();
  return (
    <p className="flex items-center gap-1.5 text-sm text-muted">
      <span className="shrink-0 text-subtle">
        <FileIcon />
      </span>
      <button
        type="button"
        onClick={open}
        className="cursor-pointer underline decoration-line-active underline-offset-4 hover:text-foreground hover:decoration-foreground"
        data-testid="extra-files-line"
      >
        {text}
      </button>
    </p>
  );
}
