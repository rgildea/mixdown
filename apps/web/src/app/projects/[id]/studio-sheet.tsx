"use client";

import { useEffect, useId, useOptimistic, useRef, useState, useTransition, type CSSProperties, type ReactNode } from "react";
import { DndContext, DragOverlay, closestCenter, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useRouter } from "next/navigation";
import { Button, ErrorText, buttonClasses, cx } from "@/components/ui";
import { moveItem, trackNumber } from "@/lib/project-rules";
import { GripIcon } from "@/components/grip-icon";
import {
  DragHandle,
  glowRow,
  liftedClass,
  reorderAnnouncements,
  reorderDropAnimation,
  reorderModifiers,
  slotClass,
  useMoveItems,
  useReorderSensors,
} from "@/components/sortable";
import { ChangeRequests } from "@/components/change-requests";
import { useTrackActions, type TrackActionsProps } from "./track-actions";
import { TrackTitle, requestRename } from "./track-title";
import { reorderTracks } from "@/app/project-actions";
import { DropNotices, NewTracksSlot, useTargetDrop } from "./project-drop";
import { rowTarget } from "@/lib/drop-rules";
import { UploadIcon } from "@/components/upload-icon";

export type StudioSheetTrack = {
  id: string;
  title: string;
  href: string;
  /** "3:41 · 3 versions", or "No mix yet". */
  sub: string;
  playable: boolean;
  /** "v3" (current) or null. */
  version: string | null;
  /** The current version's id and number, or null with no mix. */
  currentVersionId: string | null;
  currentVersionNumber: number | null;
  /** Unresolved comments by anyone on the current version (#292): the studio's fix list for this track. */
  openComments: number;
  /** Resolved comments on the current version (#773): how far the change requests have come. */
  resolvedComments: number;
  /** Who played the current version (#454): "Partly played by J.M.". Null with no mix, or before the project is shared. */
  played: string | null;
  /** The review status cell (#93), rendered on the server. */
  status: ReactNode;
  /** Its current version is approved (a change request beside it then names no next step, #229). */
  approved: boolean;
  /** Open change requests on the current version (#93): who asked; the open comments say what (#292). */
  requests: readonly { name: string; recorder?: string | null }[];
  /** The caution about a verdict with no play recorded (#956): a line under the version and length line. */
  unplayed?: ReactNode;
  /** The latest withdrawn approval of the current version (#235): a line under the version and length line (#621). */
  withdrawn?: ReactNode;
  /** A delivery line under the row (#103): "Deliver v3 instead of v2?" or "v3 is newer than delivered v2". */
  notice?: ReactNode;
  actions: Omit<TrackActionsProps, "projectId" | "trackId" | "title">;
};

// The selected track's glyph: three amber bars where its number would be (as on the client's sheet, #20).
function Playing() {
  return (
    <span aria-hidden="true" className="inline-flex h-3 items-end gap-0.5">
      {[7, 12, 4].map((h, i) => (
        <i key={i} className="block w-[3px] rounded-[1px] bg-primary" style={{ height: h }} />
      ))}
    </span>
  );
}

type Moved = { id: string; title: string; toNumber: string; previous: string[] };

/**
 * STATUS on a phone (#297): collapsed to no width rather than `display: none`, so every row keeps all five columns. A hidden cell doesn't count as a column, so a row with a `colSpan` (the change requests) would
 * otherwise add empty columns on a phone, which take their width from TITLE.
 */
const phoneCollapsed = "max-sm:invisible max-sm:w-0 max-sm:overflow-hidden max-sm:p-0 max-sm:text-[0px] max-sm:*:hidden";

/**
 * The studio's track sheet on the project page (#246, mockup A), between the player and the comments: every track in
 * order, the selected one highlighted. Another track's title selects it (`?track=<id>`, a page load, as on the client's
 * view). Since #464 the selected row alone shows Upload vN, and rows have no rename pencil: every row's ⋯ menu has Upload
 * and Rename… (which opens the heading's rename field). On a phone the status moves under the title.
 *
 * Reorder (#261; lift and placeholder, approved prototype): every row has a drag handle (see `sortable.tsx`). A drop
 * saves the whole list at once (`reorderTracks`, a Server Action that refreshes the page, ADR 0022); the dropped order
 * shows meanwhile (`useOptimistic`) and the player keeps playing. The numbers follow, the moved row glows, and a short
 * notice offers Undo. Each row's ⋯ menu also has Move up and Move down (#699), for a pointer that can't drag: the same
 * save, notice and announcement. The database decides
 * who may and refuses a stale list. Each track is its own `<tbody>` (its row and its change requests move together).
 */
export function StudioSheet({
  projectId,
  tracks,
  selected,
  footer,
}: {
  projectId: string;
  tracks: StudioSheetTrack[];
  selected: number;
  /** The sheet's last row: the client's overall review notes (#290), rendered on the server. */
  footer?: ReactNode;
}) {
  // The order shown: the server's, or a drop's while it saves (then the refreshed page has it).
  const [ids, showOrder] = useOptimistic(tracks.map((t) => t.id));
  const byId = new Map(tracks.map((t) => [t.id, t]));
  const selectedId = tracks[selected]?.id;

  const [activeId, setActiveId] = useState<string | null>(null);
  const [moved, setMoved] = useState<Moved | null>(null);
  // Bumped on every drop, so the glow replays on the same row.
  const [glow, setGlow] = useState<{ id: string; n: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [announce, setAnnounce] = useState("");
  // Saves never overlap: the handles are busy meanwhile.
  const [busy, startSaving] = useTransition();
  const helpId = useId();
  const sensors = useReorderSensors();
  const titleOf = (id: string) => byId.get(id)?.title ?? "";
  const numberOf = (id: string) => trackNumber(Math.max(0, ids.indexOf(id)));

  // The notice goes after a while; a new move replaces it.
  useEffect(() => {
    if (!moved) return;
    const t = setTimeout(() => setMoved(null), 10_000);
    return () => clearTimeout(t);
  }, [moved]);

  /** Saves `next`; if the server refuses, the saved order comes back with its error. */
  function save(next: string[], onSaved: () => void) {
    setError(null);
    startSaving(async () => {
      showOrder(next);
      const r = await reorderTracks({ projectId, trackIds: next }).catch(() => ({ ok: false as const, error: "Couldn't reach the server. Try again." }));
      if (!r.ok) {
        setMoved(null);
        setError(r.error);
        setAnnounce(r.error);
        return;
      }
      onSaved();
    });
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    setActiveId(null);
    if (!over || active.id === over.id) return;
    move(String(active.id), ids.indexOf(String(over.id)));
  }

  /** Moves track `id` to place `to` and saves: a drop, or Move up / Move down in its ⋯ menu (#699). */
  function move(id: string, to: number) {
    const from = ids.indexOf(id);
    if (busy || from < 0 || to < 0 || to >= ids.length) return;
    const previous = ids;
    const title = titleOf(id);
    setMoved(null);
    setGlow((g) => ({ id, n: (g?.n ?? 0) + 1 }));
    save(moveItem(ids, from, to), () => {
      setMoved({ id, title, toNumber: trackNumber(to), previous });
      setAnnounce(`Moved ${title} to ${trackNumber(to)}.`);
    });
  }

  function undo() {
    if (!moved || busy) return;
    const { previous, title, id } = moved;
    setGlow((g) => ({ id, n: (g?.n ?? 0) + 1 }));
    save(previous, () => {
      setMoved(null);
      setAnnounce(`Moved ${title} back.`);
    });
  }

  const active = activeId ? byId.get(activeId) : undefined;
  return (
    <div className="flex flex-col gap-2">
      <DropNotices />
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={reorderModifiers}
        accessibility={{
          announcements: reorderAnnouncements(titleOf, numberOf, trackNumber(ids.length - 1)),
          screenReaderInstructions: { draggable: "Drag to change the running order, or press Space, then the arrow keys, then Space again." },
        }}
        onDragStart={(e) => {
          setMoved(null);
          setError(null);
          setActiveId(String(e.active.id));
        }}
        onDragCancel={() => setActiveId(null)}
        onDragEnd={onDragEnd}
      >
        <div className="overflow-hidden rounded-card border border-line bg-surface">
          {/* Two-line rows (#621, mockup approved 2026-12-10): TRK sits tight against TITLE, and TITLE (`w-full`; its cells
              `max-w-0`, so a long title truncates instead of widening the table) takes the middle. STATUS, the upload icon
              and ⋯ are laid out from the right at the width their content needs. The version, length and open comments
              are on the line under the title. */}
          <table className="w-full border-collapse text-left" aria-label="Tracks">
            <thead className="bg-surface-sunken font-mono text-xs text-subtle">
              <tr className="border-b border-line">
                <th scope="col" className="w-10 py-2 pl-3 font-normal max-sm:w-8 max-sm:pl-2">
                  <span className="block min-w-7 max-sm:min-w-6">
                    <span className="sr-only">Move</span>
                  </span>
                </th>
                <th scope="col" className="py-2 pr-2 pl-1 font-normal">
                  <span className="block min-w-5">TRK</span>
                </th>
                <th scope="col" className="w-full py-2 pr-4 pl-2 font-normal">TITLE</th>
                <th scope="col" className={cx("px-3 py-2 text-right font-normal", phoneCollapsed)}>STATUS</th>
                <th scope="col" className="py-2 pr-3 font-normal">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <SortableContext items={ids} strategy={verticalListSortingStrategy}>
              {ids.map((id, i) => {
                const t = byId.get(id);
                if (!t) return null;
                return (
                  <TrackRow
                    key={id}
                    projectId={projectId}
                    track={t}
                    number={trackNumber(i)}
                    first={i === 0}
                    place={i}
                    count={ids.length}
                    move={(by) => move(id, i + by)}
                    selected={id === selectedId}
                    busy={busy || ids.length < 2}
                    helpId={helpId}
                    glow={glow?.id === id ? glow.n : 0}
                  />
                );
              })}
            </SortableContext>
          </table>
          {/* Where files dropped on the page land (#329): shown while they're dragged. */}
          <NewTracksSlot rows />
          {footer && <div className="border-t border-line-strong px-4 py-3">{footer}</div>}
        </div>
        <DragOverlay dropAnimation={reorderDropAnimation}>
          {active ? <LiftedTrack track={active} number={numberOf(active.id)} /> : null}
        </DragOverlay>
      </DndContext>
      <p id={helpId} className="sr-only">
        Drag to change the running order, or press Space, then the arrow keys, then Space again.
      </p>
      <p aria-live="assertive" className="sr-only">
        {announce}
      </p>
      {error && <ErrorText>{error}</ErrorText>}
      {moved && (
        <div
          role="status"
          className="fixed inset-x-0 bottom-6 z-40 mx-auto flex w-fit max-w-[calc(100%-2rem)] flex-wrap items-center gap-x-6 gap-y-1 rounded-card border border-line-strong bg-surface-raised px-4 py-3 text-sm shadow-popover"
        >
          <span>
            Moved <strong className="font-medium">{moved.title}</strong> to {moved.toNumber}. Your client sees the new order.
          </span>
          <Button variant="link" onClick={undo} busy={busy}>
            Undo
          </Button>
        </div>
      )}
    </div>
  );
}

/** The lifted track while it's dragged: its handle, number, title and status, on a raised card. */
function LiftedTrack({ track: t, number }: { track: StudioSheetTrack; number: string }) {
  return (
    <div data-lifted className={cx("flex items-center gap-3 px-3 py-2.5 max-sm:px-2", liftedClass)}>
      <span className="inline-flex h-8 w-6 items-center justify-center text-accent-text">
        <GripIcon />
      </span>
      <span className="w-8 font-mono text-sm text-subtle">{number}</span>
      <span className="min-w-0 flex-1 truncate font-medium">{t.title}</span>
      <span className="font-mono text-sm text-subtle max-sm:hidden">{t.version ?? "—"}</span>
      <span className="flex items-center gap-1.5 max-sm:hidden">{t.status}</span>
    </div>
  );
}

function TrackRow({
  projectId,
  track: t,
  number,
  first,
  place,
  count,
  move,
  selected,
  busy,
  helpId,
  glow,
}: {
  projectId: string;
  track: StudioSheetTrack;
  number: string;
  first: boolean;
  /** The row's 0-based place in the sheet, and the number of tracks (Move up / Move down, #699). */
  place: number;
  count: number;
  move: (by: -1 | 1) => void;
  selected: boolean;
  busy: boolean;
  helpId: string;
  glow: number;
}) {
  const router = useRouter();
  // Rename… (#464): rows have no pencil; it selects the track (if it isn't) and opens its heading's rename field.
  const rename = () => {
    requestRename(t.id);
    if (!selected) router.push(t.href, { scroll: false });
  };
  // Move up / Move down (#699): the same save as a drop, for a pointer that can't drag.
  const moves = useMoveItems(place, count, move, busy);
  const { uploadIconButton, menu, status, hidden, busy: uploading, fileName } = useTrackActions({ projectId, trackId: t.id, title: t.title, ...t.actions }, { rename, moves });
  // Files dragged from the desktop over this row (#329): its next version, or refused.
  const drop = useTargetDrop(rowTarget(t.id));
  // A track's first upload shows in place of "No mix yet", with a dropped file's name (329-progress), until its mix is
  // here (#950); a dropped file's failed upload too.
  const firstUpload = !t.playable && (uploading || fileName !== undefined);
  // The version, open-comment count and change requests are the server's: Make current refreshes the page (ADR 0022).
  const { version, openComments: open } = t;
  const sortable = useSortable({ id: t.id });
  const { setNodeRef, transform, transition, isDragging } = sortable;
  // Cells carry the slide (not the <tbody>: every browser transforms table cells).
  const rowRef = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    if (glow > 0) glowRow(rowRef.current);
  }, [glow]);
  const motion = { "--sort-transform": CSS.Translate.toString(transform) ?? "none", "--sort-transition": transition ?? "none" } as CSSProperties;
  return (
    <tbody ref={setNodeRef} style={motion} className="sortable-group" data-file-drop={rowTarget(t.id)}>
      <tr
        ref={rowRef}
        aria-label={t.title}
        aria-current={selected ? "true" : undefined}
        data-track-row=""
        className={cx(
          "align-middle",
          !first && "border-t border-line",
          (selected || drop) && "bg-accent-surface",
          isDragging && slotClass,
          // The drop edge (#329 mockups 329-a-row, 329-refused): apart from the selected row's amber bar.
          drop && "outline-2 -outline-offset-2 outline-dashed",
          drop && (drop.kind === "over" ? "outline-primary" : "outline-danger"),
        )}
        style={{ boxShadow: selected && !isDragging ? "inset 3px 0 0 var(--primary)" : undefined }}
      >
        <td className="py-2.5 pl-3 max-sm:pl-2">
          <DragHandle label={`Move ${t.title}`} sortable={sortable} busy={busy} lifted={isDragging} describedBy={helpId} />
        </td>
        <td className="py-2.5 pr-2 pl-1 font-mono text-sm text-subtle">
          {selected ? (
            <>
              <Playing />
              <span className="sr-only">{number}, selected</span>
            </>
          ) : (
            number
          )}
        </td>
        <td className="max-w-0 py-2.5 pr-4 pl-2">
          {/* The name (#137); another track's name selects it. Rename is in the ⋯ menu (#464), no pencil. */}
          <TrackTitle
            pencil={false}
            trackId={t.id}
            title={t.title}
            href={selected ? undefined : t.href}
            className={cx(
              selected
                ? cx("font-medium", !t.playable && "text-subtle")
                : cx(
                    "underline underline-offset-4 hover:decoration-line-active",
                    t.playable ? "font-medium decoration-line-strong" : "text-subtle decoration-line",
                  ),
            )}
            below={
              firstUpload ? undefined : (
                <>
                    {/* "v2 · 3:57 · 2 versions · 1 open comment" (#621): the old VERSION and OPEN CMTS columns. A withdrawn
                        approval goes on its own line under it, so the version and count always show. Who played it comes last
                        (#454, studio A); on a phone the line wraps. */}
                    <p className="text-xs text-subtle sm:truncate">
                      {version && `${version} · `}
                      {t.sub}
                      {t.currentVersionId && open > 0 && (
                        <>
                          {" · "}
                          <span className="font-medium text-accent-text">
                            {open} open {open === 1 ? "comment" : "comments"}
                          </span>
                        </>
                      )}
                      {t.played && ` · ${t.played}`}
                    </p>
                    {t.unplayed}
                    {t.withdrawn}
                </>
              )
            }
          />
          {t.status && <div className="mt-1 flex flex-wrap items-center gap-1.5 sm:hidden">{t.status}</div>}
          {status && <div className="mt-2">{status}</div>}
        </td>
        {/* Right-aligned, at the width its content needs (#621). */}
        <td className={cx("px-3 py-2.5 text-right", phoneCollapsed)} data-testid="track-status">
          {/* `w-max max-w-64`: the status's own width, so a badge and short names stay on one line, but never over 16rem;
              a long list of names (guests type up to 80 characters) wraps there instead of squeezing TITLE (#621). The
              items may shrink and break anywhere, tags included ("Changes requested by …" and a name with no spaces),
              or they would spill left over TITLE. */}
          <span className="ml-auto flex w-max max-w-64 flex-wrap items-center justify-end gap-x-1.5 gap-y-1 wrap-anywhere *:min-w-0 *:whitespace-normal!">
            {t.status}
          </span>
        </td>
        <td className="relative py-2.5 pr-3">
          <div className="flex items-center justify-end gap-1">
            {/* The upload icon on the selected row only (#464, icon-only since #621); the others have Upload in ⋯ and
                still take a dropped file. Not on a track with no mix: its player slot has Upload mix (#534, S9). */}
            <span className="max-sm:hidden">{selected && t.currentVersionId !== null && uploadIconButton}</span>
            {menu}
          </div>
          {drop && (
            // While files are dragged over the row, a label says what a drop does (amber: design-system exception for the
            // length of the drag; red when refused). It floats over the row's right end, so no column moves (#621). Not
            // a button: the pointer is dragging.
            <span
              data-testid="row-drop-label"
              className={buttonClasses({
                variant: drop.kind === "over" ? "primary" : "danger",
                size: "sm",
                className: "absolute top-1/2 right-3 z-10 h-8 -translate-y-1/2 gap-1.5 px-3 text-xs whitespace-nowrap max-sm:hidden",
              })}
            >
              {drop.kind === "over" && <UploadIcon />}
              {drop.label}
            </span>
          )}
          {hidden}
        </td>
      </tr>
      {t.notice && (
        <tr
          aria-label={`Notes on ${t.title}`}
          className={cx(isDragging ? slotClass : selected && "bg-accent-surface shadow-[inset_3px_0_0_var(--primary)]")}
        >
          <td />
          <td colSpan={4} className="pr-4 pb-3 pl-10">
            {t.notice}
          </td>
        </tr>
      )}
      {t.requests.length > 0 && (
        // Who asked for changes on this version, and a link to the open comments that say what (#292).
        <tr
          aria-label={`Change requests on ${t.title}`}
          className={cx(isDragging ? slotClass : selected && "bg-accent-surface shadow-[inset_3px_0_0_var(--primary)]")}
        >
          <td />
          {/* From TRK to the end on every screen (#297), lined up with the title (TRK is 2rem, the title's pl-2). */}
          <td colSpan={4} className="pr-4 pb-3 pl-10">
            <ChangeRequests
              projectId={projectId}
              trackId={t.id}
              versionNumber={t.currentVersionNumber}
              requests={t.requests}
              open={t.openComments}
              resolved={t.resolvedComments}
              approved={t.approved}
            />
          </td>
        </tr>
      )}
    </tbody>
  );
}
