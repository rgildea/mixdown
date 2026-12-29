import "client-only";
import { useId, useRef, useState, type CSSProperties } from "react";
import { DndContext, DragOverlay, closestCenter, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Button, Input, cx } from "@/components/ui";
import { DragHandle, liftedClass, reorderAnnouncements, reorderDropAnimation, reorderModifiers, slotClass, useReorderSensors } from "@/components/sortable";
import { GripIcon } from "@/components/grip-icon";
import { TagDisclosure, TagListBox, TitleTagChip } from "@/components/tag-list";
import { trackNumber } from "@/lib/project-rules";
import { formatBytes, FORMATS_TEXT, MAX_UPLOAD_BYTES } from "@/lib/upload-rules";
import { readAudioTags, type AudioTags } from "@/lib/audio-tags";
import { checkPickedFile, pickDetails, pickNote } from "@/components/version-upload";
import { leftOutReason } from "@/lib/track-file-rules";
import { displayedTitle, tagList, type TagLine } from "@/lib/tag-rules";

// The list of files that become tracks, one each (#328, mockup 328-form-a; tags #253): grip to reorder, number, editable
// title, file name, where the title came from and the file's tags. Shared by New project and Add track's several files
// (#329, mockup 329-phone), which numbers them after the project's last track.

/** A file in the list. */
export type FileListRow = {
  key: string;
  file: File;
  name: string;
  size: number;
  lastModified: number;
  /** "WAV · 48 kHz · 24-bit · Stereo" (#566), or null when its header can't be read. */
  details: string | null;
  tags: AudioTags;
  lines: TagLine[];
  /** What the engineer typed in the title field, or null to show the title tag or file name. */
  typed: string | null;
  open: boolean;
  note: string | null;
};

let nextKey = 0;

/** A new row for a file that passed the upload checks, with its details, tags and the note about it (if any). */
export function fileListRow(file: File, details: string | null, tags: AudioTags, note: string | null): FileListRow {
  return {
    key: `f${nextKey++}`,
    file,
    name: file.name,
    size: file.size,
    lastModified: file.lastModified,
    details,
    tags,
    lines: tagList(tags),
    typed: null,
    open: false,
    note,
  };
}

/** A track's title as shown and created: typed text, else its title tag, else its file name. */
export const rowTitle = (r: FileListRow) => displayedTitle(r.name, r.tags.title, r.typed).title;

/** A file that can't be uploaded, and why ("Left out notes.txt: not an audio file we can play."). */
export type LeftOut = { name: string; reason: string };

/**
 * Checks files for a list (#328, #329): the ones that can be uploaded become rows, with their details, tags and pick note; the
 * rest are left out, with why. In the order given.
 */
export async function checkFiles(files: File[]): Promise<{ rows: FileListRow[]; leftOut: LeftOut[] }> {
  const checked = await Promise.all(
    files.map(async (file) => {
      const err = await checkPickedFile(file);
      if (err) return { file, err, note: null, details: null, tags: {} };
      const [note, details, tags] = await Promise.all([pickNote(file), pickDetails(file), readAudioTags(file)]);
      return { file, err, note, details, tags };
    }),
  );
  return {
    rows: checked.flatMap(({ file, err, note, details, tags }) => (err ? [] : [fileListRow(file, details, tags, note)])),
    leftOut: checked.flatMap((c) => (c.err ? [{ name: c.file.name, reason: leftOutReason(c.err) }] : [])),
  };
}

/**
 * The list's rows as New project and Add track's several files keep them (#351: one copy of what both did). `rowsRef`
 * reads the latest rows after an await. `check` checks added files (`checking` counts the checks running) and says
 * which were left out; it returns the new rows for the form to place.
 */
export function useFileRows({ onChange }: { onChange?: (rows: FileListRow[]) => void } = {}) {
  const [rows, setRowsState] = useState<FileListRow[]>([]);
  const rowsRef = useRef(rows);
  const [checking, setChecking] = useState(0);
  const [leftOut, setLeftOut] = useState<LeftOut[]>([]);

  function setRows(next: FileListRow[]) {
    rowsRef.current = next;
    setRowsState(next);
    onChange?.(next);
  }

  async function check(files: File[]) {
    setChecking((n) => n + 1);
    const r = await checkFiles(files);
    setChecking((n) => n - 1);
    setLeftOut(r.leftOut);
    return r.rows;
  }

  return {
    rows,
    rowsRef,
    setRows,
    checking: checking > 0,
    leftOut,
    check,
    update: (key: string, change: Partial<FileListRow>) => setRows(rowsRef.current.map((x) => (x.key === key ? { ...x, ...change } : x))),
    remove: (key: string) => setRows(rowsRef.current.filter((x) => x.key !== key)),
  };
}

/** The files a check or a drop left out, each with why. */
export function LeftOutNote({ leftOut }: { leftOut: LeftOut[] }) {
  if (leftOut.length === 0) return null;
  return (
    <div role="status" className="flex flex-col gap-1 rounded-control border border-line-strong bg-surface-sunken px-4 py-3 text-sm text-muted">
      {leftOut.map((l, i) => (
        <p key={i}>
          Left out <span className="font-mono text-foreground">{l.name}</span>
          {l.reason}
        </p>
      ))}
    </div>
  );
}

/**
 * The track list: `first` is the index of its first track (0 in a new project; the track count when adding to one), so
 * the numbers say where each lands. `legend` follows "Tracks · " ("3 files, ordered by file name"); `hint` goes under
 * the list. `dragging`: files are dragged over the page, so the add row shows it takes them.
 */
export function TrackFileList({
  rows,
  first = 0,
  busy,
  legend,
  hint,
  dragging,
  onPick,
  onMove,
  onChange,
  onRemove,
}: {
  rows: FileListRow[];
  first?: number;
  busy: boolean;
  legend: string;
  hint: string | null;
  dragging: boolean;
  onPick: () => void;
  onMove: (from: number, to: number) => void;
  onChange: (key: string, change: Partial<FileListRow>) => void;
  onRemove: (key: string) => void;
}) {
  const helpId = useId();
  const sensors = useReorderSensors();
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const n = rows.length;
  const anyTags = rows.some((r) => r.lines.length > 0);
  const active = activeKey ? rows.find((r) => r.key === activeKey) : undefined;

  function onDragEnd({ active, over }: DragEndEvent) {
    setActiveKey(null);
    const from = rows.findIndex((r) => r.key === active.id);
    const to = over ? rows.findIndex((r) => r.key === over.id) : -1;
    if (from < 0 || to < 0 || from === to) return;
    onMove(from, to);
  }

  return (
    <fieldset disabled={busy} className="flex min-w-0 flex-col gap-1 disabled:opacity-50">
      <legend className="mb-1 text-sm font-medium">
        Tracks
        <span className="font-normal text-subtle">
          {" "}
          · {legend}
        </span>
      </legend>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={reorderModifiers}
        accessibility={{
          announcements: reorderAnnouncements(
            (id) => {
              const r = rows.find((x) => x.key === id);
              return (r && rowTitle(r)) || "the track";
            },
            (id) => trackNumber(first + Math.max(0, rows.findIndex((r) => r.key === id))),
            trackNumber(first + n - 1),
          ),
          screenReaderInstructions: { draggable: "Drag to change the running order, or press Space, then the arrow keys, then Space again." },
        }}
        onDragStart={(e) => setActiveKey(String(e.active.id))}
        onDragCancel={() => setActiveKey(null)}
        onDragEnd={onDragEnd}
      >
        <div className="overflow-hidden rounded-card border border-line bg-surface">
          <ol aria-label="Tracks">
            <SortableContext items={rows.map((r) => r.key)} strategy={verticalListSortingStrategy}>
              {rows.map((r, i) => (
                <FileRow
                  key={r.key}
                  row={r}
                  number={trackNumber(first + i)}
                  busy={busy}
                  helpId={helpId}
                  anyTags={anyTags}
                  onTitle={(value) => onChange(r.key, { typed: value })}
                  // Cleared: back to the title tag, else the file name (RG, 2026-11-27).
                  onTitleBlur={() => r.typed !== null && r.typed.trim() === "" && onChange(r.key, { typed: null })}
                  onToggle={() => onChange(r.key, { open: !r.open })}
                  onRemove={() => onRemove(r.key)}
                />
              ))}
            </SortableContext>
          </ol>
          <div
            className={cx(
              "flex items-center gap-2 px-4 py-3 text-sm text-subtle",
              dragging ? "border-2 border-dashed border-primary bg-accent-surface text-foreground" : "border-t border-dashed border-line-active",
            )}
          >
            <Button variant="link" onClick={onPick} className="max-sm:hidden">
              Add files
            </Button>
            <Button size="sm" onClick={onPick} className="sm:hidden">
              Choose files
            </Button>
            <span className="max-sm:hidden">
              or drop more here · {FORMATS_TEXT}, up to {MAX_UPLOAD_BYTES / 1024 / 1024} MB each
            </span>
          </div>
        </div>
        <DragOverlay dropAnimation={reorderDropAnimation}>
          {active ? (
            <div className={cx("flex items-center gap-3 px-4 py-3", liftedClass)}>
              <span className="inline-flex h-8 w-6 items-center justify-center text-accent-text">
                <GripIcon />
              </span>
              <span className="w-6 font-mono text-sm text-subtle">{trackNumber(first + rows.indexOf(active))}</span>
              <span className="min-w-0 flex-1 truncate font-medium">{rowTitle(active)}</span>
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
      {hint && <p className="text-xs text-subtle">{hint}</p>}
      <p id={helpId} className="sr-only">
        Drag to change the running order, or press Space, then the arrow keys, then Space again.
      </p>
    </fieldset>
  );
}

/**
 * A file in the New project track list: grip, number, editable title, then file name, size and details (#566), where the title came
 * from ("Title tag") and its tags, which open in place (mockup 253-a), and × to remove it. When no file in the list has
 * tags, a row says nothing about tags (253-a-notags): the line under the list does.
 */
function FileRow({
  row: r,
  number,
  busy,
  helpId,
  anyTags,
  onTitle,
  onTitleBlur,
  onToggle,
  onRemove,
}: {
  row: FileListRow;
  number: string;
  busy: boolean;
  helpId: string;
  anyTags: boolean;
  onTitle: (value: string) => void;
  onTitleBlur: () => void;
  onToggle: () => void;
  onRemove: () => void;
}) {
  const sortable = useSortable({ id: r.key });
  const { setNodeRef, transform, transition, isDragging } = sortable;
  const style: CSSProperties = { transform: CSS.Translate.toString(transform), transition };
  const shown = displayedTitle(r.name, r.tags.title, r.typed);
  const tagsId = `${r.key}-tags`;
  const meta: React.ReactNode[] = [
    <span key="file" className="min-w-0 truncate font-mono">
      {r.name}
    </span>,
    r.details ? `${formatBytes(r.size)} · ${r.details}` : formatBytes(r.size),
  ];
  if (anyTags && r.lines.length === 0) meta.push("No tags");
  if (r.lines.length > 0) {
    if (shown.source === "tag") meta.push(<TitleTagChip key="chip" />);
    else if (shown.source === "file") meta.push("No title tag");
    meta.push(<TagDisclosure key="tags" count={r.lines.length} open={r.open} controls={tagsId} onToggle={onToggle} />);
  }
  return (
    <li
      ref={setNodeRef}
      style={style}
      aria-label={r.name}
      className={cx("flex items-start gap-3 border-t border-line px-4 py-3 first:border-t-0 max-sm:gap-2 max-sm:px-3", isDragging && slotClass)}
    >
      <DragHandle label={`Move ${shown.title || r.name}`} sortable={sortable} busy={busy} lifted={isDragging} describedBy={helpId} className="mt-1" />
      <span className="mt-2.5 w-6 shrink-0 font-mono text-sm text-subtle">{number}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <Input
          aria-label={`Title of track ${number}`}
          value={r.typed ?? shown.title}
          required
          maxLength={200}
          onChange={(e) => onTitle(e.currentTarget.value)}
          onBlur={onTitleBlur}
        />
        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-subtle">
          {/* Each item ends with its own "·", so a wrapped line never starts with one (phone, 253-phone). Text isn't a flex
              box, so its "·" follows the last word when the text itself wraps (#566). */}
          {meta.map((item, i) => (
            <span key={i} className={cx(typeof item !== "string" && "inline-flex items-center gap-1.5", i === 0 && "min-w-0")}>
              {item}
              {i < meta.length - 1 && <span aria-hidden="true">{typeof item === "string" && "\u00a0"}·</span>}
            </span>
          ))}
        </div>
        {r.open && r.lines.length > 0 && <TagListBox id={tagsId} lines={r.lines} label={`Tags in ${r.name}`} className="mt-1" />}
        {r.note && <p className="text-xs text-muted">{r.note}</p>}
      </div>
      <button
        type="button"
        aria-label={`Remove ${r.name}`}
        onClick={onRemove}
        className="mt-1 inline-flex size-8 shrink-0 items-center justify-center rounded-control text-faint hover:text-foreground"
      >
        ×
      </button>
    </li>
  );
}

