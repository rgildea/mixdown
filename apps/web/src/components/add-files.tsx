import "client-only";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { Button, cx } from "@/components/ui";
import { ACCEPT_ATTR, formatBytes, FORMATS_TEXT, MAX_UPLOAD_BYTES } from "@/lib/upload-rules";
import type { BusyStep } from "@/components/busy-block";
import { TagListBox } from "@/components/tag-list";
import { LeftOutNote, TrackFileList, type FileListRow, type LeftOut } from "@/components/track-file-list";

/**
 * The dialog New project and Add tracks open in (#534, RG 2026-12-05: a simple form is a dialog on the page it belongs
 * to). Built like Edit details and Share: a native modal dialog, a bottom sheet on a phone, but wider for the file list,
 * and it scrolls inside when the list is long. Esc closes it unless `busy` (the project or its tracks being made), and the parent's `open` is the dialog's state.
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
        if (e.target !== e.currentTarget) return; // cancelling the file picker fires cancel on its input, which bubbles here (#906)
        e.preventDefault(); // closing is the parent's call, so its state never disagrees with the dialog
        if (!busy) onClose();
      }}
      onClose={() => {
        // A close the parent didn't ask for: Chrome lets a second Esc through even when cancel is prevented (close
        // watchers). Busy, it opens again, so the form and any error stay in view; otherwise the parent hears it.
        if (!open) return;
        if (busy) ref.current?.showModal();
        else onClose();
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

/** The busy block's step while track `n` of `of` is made (#812). One track has no count: its bar would stand still. */
export function makingStep(n: number, of: number): BusyStep {
  return of === 1 ? { label: "Making the track…" } : { label: "Making the tracks", count: { n, of } };
}

/**
 * The one "add files" part of New project and Add tracks (#534, review finding S2): with no file, a drop zone with
 * Choose files; with files, the track list (#328, #253), which takes more. `single` (New project's one file, a single)
 * replaces the list with what the form shows for it. Several files at once from the picker, iPhone too. `one` (a track's
 * next version, #769) takes a single file: never a list, and picking again replaces it.
 */
export function AddFilesField(props: AddFilesProps) {
  const { rows, busy, emptyHint, dragging, checking, leftOut, singleHint, onAdd, onRemove } = props;
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const pick = () => input.current?.click();
  const n = rows.length;
  const showing = n === 0 ? "drop-zone" : props.one || (singleHint !== undefined && n === 1) ? "single" : "list";
  // Drop zone, single file and list replace each other, and the button that had focus goes with the old one: focus moves
  // to the new one's first button (#901). Focus that's still somewhere, such as the title being typed, stays there.
  const shown = useRef(showing);
  useEffect(() => {
    if (shown.current === showing) return;
    shown.current = showing;
    if (document.activeElement === document.body) root.current?.querySelector("button")?.focus();
  }, [showing]);
  return (
    <div ref={root} className="flex flex-col gap-2">
      <input
        ref={input}
        type="file"
        multiple={!props.one}
        accept={ACCEPT_ATTR}
        data-testid="add-files-input"
        hidden // not just sr-only: a dialog's first focus would land on it, showing no focus ring (#889)
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files ?? []);
          e.currentTarget.value = ""; // picking the same file again still reports it
          if (files.length > 0) onAdd(files);
        }}
      />
      {showing === "drop-zone" ? (
        <>
          <fieldset
            disabled={busy}
            aria-describedby={hintId}
            className={cx(
              "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card p-4 disabled:opacity-50",
              dragging ? "border-2 border-dashed border-primary bg-accent-surface" : "border border-dashed border-line-strong",
            )}
          >
            <legend className="sr-only">{props.one ? "Mix file" : "Mix files"}</legend>
            <Button onClick={pick}>{props.one ? "Choose file" : "Choose files"}</Button>
            <span className="text-xs text-subtle">
              <span className="pointer-coarse:hidden">or drop {props.one ? "it" : "them"} here · </span>
              {FORMATS_TEXT}, up to {MAX_UPLOAD_BYTES / 1024 / 1024} MB{!props.one && " each"}
            </span>
          </fieldset>
          <p id={hintId} className="text-xs text-subtle">
            {emptyHint}
          </p>
        </>
      ) : props.one || showing === "single" ? (
        <SingleFile row={rows[0]} busy={busy} pickLabel={props.one ? "Choose another" : "Add files"} hint={singleHint} onPick={pick} onRemove={() => onRemove(rows[0].key)} />
      ) : (
        <TrackFileList
          rows={rows}
          first={props.first}
          busy={busy}
          legend={props.legend}
          hint={props.hint}
          dragging={dragging}
          onPick={pick}
          onMove={props.onMove}
          onChange={props.onChange}
          onRemove={onRemove}
        />
      )}
      {checking && <p className="text-sm text-muted">Checking the files…</p>}
      <LeftOutNote leftOut={leftOut} />
    </div>
  );
}

type AddFilesProps = {
  rows: FileListRow[];
  busy: boolean;
  /** The line under the empty drop zone: what the files become. */
  emptyHint: string;
  /** Files are dragged over the dialog. */
  dragging: boolean;
  checking: boolean;
  leftOut: LeftOut[];
  /** New project (#199): one file is a single, shown as its own box with this line under it instead of a list. */
  singleHint?: string;
  onAdd: (files: File[]) => void;
  onRemove: (key: string) => void;
} & (
  | { one: true }
  | {
      one?: false;
      first?: number;
      legend: string;
      hint: string | null;
      onMove: (from: number, to: number) => void;
      onChange: (key: string, change: Partial<FileListRow>) => void;
    }
);

/** New project's one file (#199, #328) or a new version's (#769): its name and size, the button to pick again, × to remove it, its pick note and tags. */
function SingleFile({
  row,
  busy,
  pickLabel,
  hint,
  onPick,
  onRemove,
}: {
  row: FileListRow;
  busy: boolean;
  pickLabel: string;
  hint?: string;
  onPick: () => void;
  onRemove: () => void;
}) {
  return (
    <fieldset disabled={busy} className="flex flex-col gap-2 disabled:opacity-50">
      <legend className="sr-only">Mix file</legend>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card border border-dashed border-line-active bg-surface p-4">
        <Button onClick={onPick}>{pickLabel}</Button>
        <span className="min-w-0 truncate font-mono text-sm">{row.name}</span>
        <span className="text-sm text-subtle">{formatBytes(row.size)}</span>
        <button
          type="button"
          aria-label={`Remove ${row.name}`}
          onClick={onRemove}
          className="ml-auto inline-flex size-8 items-center justify-center rounded-control text-faint hover:text-foreground"
        >
          ×
        </button>
      </div>
      {hint && <p className="text-xs text-subtle">{hint}</p>}
      {row.note && <p className="text-xs text-muted">{row.note}</p>}
      {row.lines.length > 0 && <TagListBox lines={row.lines} label={`Tags in ${row.name}`} />}
    </fieldset>
  );
}
