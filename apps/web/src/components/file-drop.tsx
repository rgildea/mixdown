import "client-only";
import { useEffect, useRef, useState } from "react";
import { cx } from "@/components/ui";

// Dropping files from the desktop on a page (#328, mockup 328-drop-a): the page listens on `window`, so a drop anywhere
// counts, and a drop never makes the browser open the file in the tab (that would end any upload running there).
// Only drags that carry files count: reordering tracks (dnd-kit) uses pointer events, not HTML drag and drop.
// A page can have drop targets inside it (#329: a track row, a project row): an element marked `data-file-drop="<id>"`
// is the target while the pointer is over it or anything inside it; elsewhere the target is null (the page itself).

/**
 * A drag of files over the page: how many (null where the browser doesn't say), where the pointer is, and the
 * `data-file-drop` target under it (null: the page).
 */
export type FileDrag = { count: number | null; x: number; y: number; target: string | null };

/** The `data-file-drop` value of the element under the pointer, or of the nearest one around it. */
function targetOf(e: DragEvent): string | null {
  const el = e.target instanceof Element ? e.target.closest("[data-file-drop]") : null;
  return el?.getAttribute("data-file-drop") ?? null;
}

const carriesFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");

function fileCount(e: DragEvent): number | null {
  const n = Array.from(e.dataTransfer?.items ?? []).filter((i) => i.kind === "file").length;
  return n > 0 ? n : null;
}

/**
 * Follows files dragged over the window. `onDrop` gets the dropped files while `enabled`; when not (an upload is
 * running), the drop is still swallowed so the browser doesn't open the file. Returns the drag in progress, or null.
 */
export function useFileDrop({
  enabled,
  onDrop,
}: {
  enabled: boolean;
  /** The dropped files and the target they were dropped on (null: the page). */
  onDrop: (files: File[], target: string | null) => void;
}): FileDrag | null {
  const [drag, setDrag] = useState<FileDrag | null>(null);
  const handler = useRef(onDrop);
  const on = useRef(enabled);
  useEffect(() => {
    handler.current = onDrop;
    on.current = enabled;
  });

  useEffect(() => {
    // dragenter and dragleave fire for every element crossed: the drag has left the window when they even out.
    let depth = 0;
    const enter = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      depth++;
      if (on.current) setDrag({ count: fileCount(e), x: e.clientX, y: e.clientY, target: targetOf(e) });
    };
    const over = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      e.preventDefault(); // allows the drop
      if (e.dataTransfer) e.dataTransfer.dropEffect = on.current ? "copy" : "none";
      if (!on.current) return;
      const target = targetOf(e);
      setDrag((d) =>
        d && d.x === e.clientX && d.y === e.clientY && d.target === target
          ? d
          : { count: d?.count ?? fileCount(e), x: e.clientX, y: e.clientY, target },
      );
    };
    const leave = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDrag(null);
    };
    const drop = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDrag(null);
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (on.current && files.length > 0) handler.current(files, targetOf(e));
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, []);

  return enabled ? drag : null;
}

/** "4 files", "1 file", or "" when the browser doesn't give the count during a drag. */
export const filesLabel = (count: number | null) => (count === null ? "" : `${count} ${count === 1 ? "file" : "files"}`);

/**
 * The page's dashed edge while files are dragged over it, and the badge by the pointer saying what a drop does. The
 * edge is amber while a drop lands on the page itself, grey while it's over a target inside it (`onTarget`, #329); a
 * refused drop's badge is red.
 */
export function DropFeedback({
  drag,
  badge,
  onTarget = false,
  refused = false,
}: {
  drag: FileDrag | null;
  badge: string;
  onTarget?: boolean;
  refused?: boolean;
}) {
  if (!drag) return null;
  return (
    <>
      <div
        aria-hidden
        className={cx(
          "pointer-events-none fixed inset-2 z-50 rounded-card border-2 border-dashed",
          onTarget ? "border-line-strong" : "border-primary",
        )}
      />
      <div
        aria-hidden
        data-testid="drop-badge"
        className={cx(
          "pointer-events-none fixed z-50 rounded-control border px-2 py-0.5 text-xs whitespace-nowrap shadow-popover",
          refused ? "border-danger-line bg-danger-surface text-danger-strong" : "border-line-strong bg-surface-raised text-foreground",
        )}
        style={{ left: drag.x + 16, top: drag.y + 18 }}
      >
        {badge}
      </div>
    </>
  );
}

// Files dropped on the Projects page reach the New project form, or a project page (a drop on its row, #329), through
// this module (a client-side navigation keeps it), since a File can't travel in a URL. A reload forgets them, which
// only means dropping again. `to` names where they go: null for New project, else the project's id. Add track's
// several files (#329) come with the titles the engineer gave them.
type HandOver = { files: File[]; titles?: string[] };
let pending: (HandOver & { to: string | null }) | null = null;

export function handOverFiles(files: File[], to: string | null = null, titles?: string[]) {
  pending = { to, files, titles };
}

/** The files (and titles, if given) handed over for `to` (null: New project), once: the next call returns null. */
export function takeHandedOver(to: string | null): HandOver | null {
  if (!pending || pending.to !== to) return null;
  const { files, titles } = pending;
  pending = null;
  return { files, titles };
}

/** The files handed over by the Projects page for New project, once: the next call returns null. */
export function takeHandedOverFiles(): File[] | null {
  return takeHandedOver(null)?.files ?? null;
}
