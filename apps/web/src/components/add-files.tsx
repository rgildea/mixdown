import "client-only";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { Button, cx } from "@/components/ui";
import { ACCEPT_ATTR, FORMATS_TEXT, MAX_UPLOAD_BYTES } from "@/lib/upload-rules";
import { LeftOutNote, TrackFileList, type FileListRow, type LeftOut } from "@/components/track-file-list";

/**
 * The dialog New project and Add tracks open in (#534, RG 2026-12-05: a simple form is a dialog on the page it belongs
 * to). Built like Edit details and Share: a native modal dialog, a bottom sheet on a phone, but wider for the file list,
 * and it scrolls inside when the list is long. Esc closes it unless `busy` (the project or its tracks being made).
 */
export function FilesDialog({
  open,
  title,
  meta,
  busy,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  meta?: ReactNode;
  busy: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={headingId}
      onCancel={(e) => {
        e.preventDefault(); // closing is the parent's call, so its state never disagrees with the dialog
        if (!busy) onClose();
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[640px] max-w-[calc(100%-2rem)] overflow-y-auto rounded-card border border-line-strong bg-surface-raised p-5 text-foreground shadow-popover backdrop:bg-scrim max-sm:mb-0 max-sm:max-h-[calc(100dvh-1rem)] max-sm:w-full max-sm:max-w-full max-sm:rounded-b-none"
    >
      {open && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <h2 id={headingId} className="text-heading font-semibold">
              {title}
            </h2>
            {meta && <p className="text-sm text-subtle">{meta}</p>}
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

/** A dialog's Cancel and its one primary action, side by side; stacked full width on a phone, the action on top. */
export function DialogActions({ children }: { children: ReactNode }) {
  return <div className="flex justify-end gap-3 max-sm:flex-col-reverse max-sm:*:w-full">{children}</div>;
}

/**
 * The one "add files" part of New project and Add tracks (#534, review finding S2): with no file, a drop zone with
 * Choose files; with files, the track list (#328, #253), which takes more. `single` (New project's one file, a single)
 * replaces the list with what the form shows for it. Several files at once from the picker, iPhone too.
 */
export function AddFilesField({
  rows,
  first,
  busy,
  legend,
  hint,
  emptyHint,
  dragging,
  checking,
  leftOut,
  single,
  onAdd,
  onMove,
  onChange,
  onRemove,
}: {
  rows: FileListRow[];
  first?: number;
  busy: boolean;
  legend: string;
  hint: string | null;
  /** The line under the empty drop zone: what the files become. */
  emptyHint: string;
  /** Files are dragged over the dialog. */
  dragging: boolean;
  checking: boolean;
  leftOut: LeftOut[];
  single?: ReactNode;
  onAdd: (files: File[]) => void;
  onMove: (from: number, to: number) => void;
  onChange: (key: string, change: Partial<FileListRow>) => void;
  onRemove: (key: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const pick = () => input.current?.click();
  const n = rows.length;
  return (
    <div className="flex flex-col gap-2">
      <input
        ref={input}
        type="file"
        multiple
        accept={ACCEPT_ATTR}
        tabIndex={-1}
        aria-label={n > 0 ? "Add files" : "Mix files"}
        data-testid="add-files-input"
        className="sr-only"
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files ?? []);
          e.currentTarget.value = ""; // picking the same file again still reports it
          if (files.length > 0) onAdd(files);
        }}
      />
      {n === 0 ? (
        <>
          <fieldset
            disabled={busy}
            aria-describedby={hintId}
            className={cx(
              "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card p-4",
              dragging ? "border-2 border-dashed border-primary bg-accent-surface" : "border border-dashed border-line-strong",
            )}
          >
            <legend className="sr-only">Mix files</legend>
            <Button onClick={pick}>Choose files</Button>
            <span className="text-xs text-subtle">
              <span className="pointer-coarse:hidden">or drop them here · </span>
              {FORMATS_TEXT}, up to {MAX_UPLOAD_BYTES / 1024 / 1024} MB each
            </span>
          </fieldset>
          <p id={hintId} className="text-xs text-subtle">
            {emptyHint}
          </p>
        </>
      ) : single !== undefined && n === 1 ? (
        single
      ) : (
        <TrackFileList
          rows={rows}
          first={first}
          busy={busy}
          legend={legend}
          hint={hint}
          dragging={dragging}
          onPick={pick}
          onMove={onMove}
          onChange={onChange}
          onRemove={onRemove}
        />
      )}
      {checking && <p className="text-sm text-muted">Checking the files…</p>}
      <LeftOutNote leftOut={leftOut} />
    </div>
  );
}
