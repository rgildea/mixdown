"use client";

import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { DndContext, DragOverlay, closestCenter, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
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
  useReorderSensors,
} from "@/components/sortable";
import { CURRENT_VERSION_EVENT, type CurrentVersionChange } from "@/components/mix-review";
import { ChangeRequests, useOpenComments } from "@/components/change-requests";
import { useTrackActions, type TrackActionsProps } from "./track-actions";
import { useTrackUpload } from "./track-uploads";
import { TrackTitle } from "./track-title";
import { announceTrackOrder } from "./track-order";
import { DropNotices, NewTracksSlot, trackTarget, useRowDrop } from "./project-drop";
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
  /** The review status cell (#93), rendered on the server. */
  status: ReactNode;
  /** Open change requests on the current version (#93): who asked; the open comments say what (#292). */
  requests: readonly { name: string; recorder?: string | null }[];
  /** The latest withdrawn approval of the current version (#235): replaces the length line under the title. */
  withdrawn?: ReactNode;
  actions: Omit<TrackActionsProps, "projectId" | "songId" | "title">;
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
 * VERSION, STATUS and OPEN CMTS on a phone (#297): collapsed to no width rather than `display: none`, so every row keeps
 * all seven columns. A hidden cell doesn't count as a column, so a row with a `colSpan` (the change requests) would
 * otherwise add empty columns on a phone, which take their width from TITLE (the table is `table-fixed`).
 */
const phoneCollapsed = "max-sm:invisible max-sm:w-0 max-sm:overflow-hidden max-sm:p-0 max-sm:text-[0px] max-sm:*:hidden";

/**
 * The studio's track sheet on the project page (#246, mockup A), between the player and the comments: every track in
 * order, the selected one highlighted. Another track's title selects it (`?song=<id>`, a page load, as on the client's
 * view), and the pencil beside every title renames it (#137). Each row has Upload vN and a ⋯ menu; on a phone, Upload
 * lives in the menu and the status moves under the title.
 *
 * Reorder (#261; lift and placeholder, approved prototype): every row has a drag handle (see `sortable.tsx`). A drop
 * saves at once (PUT /api/projects/:id/order with the whole list, #72) in the background, with no page refresh, so the
 * player keeps playing; the numbers follow, the moved row glows, and a short notice offers Undo. The database decides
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
  const serverIds = tracks.map((t) => t.id);
  const serverKey = serverIds.join(",");
  // The order shown: ours from a drop until the server sends a different one (the next page load).
  const [local, setLocal] = useState<{ over: string; ids: string[] } | null>(null);
  const ids = local && local.over === serverKey ? local.ids : serverIds;
  const byId = new Map(tracks.map((t) => [t.id, t]));
  const selectedId = tracks[selected]?.id;

  const [activeId, setActiveId] = useState<string | null>(null);
  const [moved, setMoved] = useState<Moved | null>(null);
  // Bumped on every drop, so the glow replays on the same row.
  const [glow, setGlow] = useState<{ id: string; n: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [announce, setAnnounce] = useState("");
  const [busy, setBusy] = useState(false);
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

  async function save(next: string[], onSaved: () => void) {
    // The order to fall back to if this save fails: the last one saved (the page isn't refreshed after a save, so the
    // server's order is still the one the page loaded with). Saves never overlap: the handles are busy meanwhile.
    const saved = ids;
    setLocal({ over: serverKey, ids: next });
    setBusy(true);
    setError(null);
    let r: { ok: true } | { ok: false; error: string };
    try {
      const res = await fetch(`/api/projects/${projectId}/order`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ songIds: next }),
      });
      r = (await res.json()) as typeof r;
    } catch {
      r = { ok: false, error: "Couldn't reach the server. Try again." };
    }
    setBusy(false);
    if (!r.ok) {
      setLocal({ over: serverKey, ids: saved });
      setMoved(null);
      setError(r.error);
      setAnnounce(r.error);
      return;
    }
    announceTrackOrder({ projectId, ids: next });
    onSaved();
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    setActiveId(null);
    if (!over || active.id === over.id || busy) return;
    const id = String(active.id);
    const from = ids.indexOf(id);
    const to = ids.indexOf(String(over.id));
    if (from < 0 || to < 0) return;
    const previous = ids;
    const title = titleOf(id);
    setMoved(null);
    setGlow((g) => ({ id, n: (g?.n ?? 0) + 1 }));
    void save(moveItem(ids, from, to), () => {
      setMoved({ id, title, toNumber: trackNumber(to), previous });
      setAnnounce(`Moved ${title} to ${trackNumber(to)}.`);
    });
  }

  function undo() {
    if (!moved || busy) return;
    const { previous, title, id } = moved;
    setGlow((g) => ({ id, n: (g?.n ?? 0) + 1 }));
    void save(previous, () => {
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
          <table className="w-full table-fixed border-collapse text-left" aria-label="Tracks">
            <thead className="bg-surface-sunken font-mono text-xs text-faint">
              <tr className="border-b border-line">
                <th scope="col" className="w-10 py-2 pl-3 font-normal max-sm:w-8 max-sm:pl-2">
                  <span className="sr-only">Move</span>
                </th>
                <th scope="col" className="w-14 px-4 py-2 font-normal max-sm:w-11 max-sm:pr-0 sm:pl-1">TRK</th>
                <th scope="col" className="px-4 py-2 font-normal">TITLE</th>
                <th scope="col" className={cx("w-20 px-4 py-2 font-normal", phoneCollapsed)}>VERSION</th>
                <th scope="col" className={cx("w-[230px] px-4 py-2 font-normal", phoneCollapsed)}>STATUS</th>
                <th scope="col" className={cx("w-24 px-4 py-2 font-normal", phoneCollapsed)}>OPEN CMTS</th>
                <th scope="col" className="w-[148px] py-2 pr-3 font-normal max-sm:w-12">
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
          <Button variant="link" onClick={undo} disabled={busy}>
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
  selected,
  busy,
  helpId,
  glow,
}: {
  projectId: string;
  track: StudioSheetTrack;
  number: string;
  first: boolean;
  selected: boolean;
  busy: boolean;
  helpId: string;
  glow: number;
}) {
  const { uploadButton, menu, status, hidden } = useTrackActions({ projectId, songId: t.id, title: t.title, ...t.actions });
  // Files dragged from the desktop over this row (#329): its next version, or refused.
  const drop = useRowDrop(t.id);
  // A track made from a dropped file shows the file's name in place of "No mix yet" until it's uploaded (329-progress).
  const { fileName } = useTrackUpload(t.id);
  const version = useCurrentVersion(t.id, t.version);
  // OPEN CMTS and the change requests follow Make current (#90), which doesn't re-render the page: requests are on the
  // server's current version, so they hide while another version is current here, until fresh data says otherwise.
  const { versionId: liveVersion, open } = useOpenComments(t.id, t.currentVersionId, t.openComments);
  const requestsShown = t.requests.length > 0 && liveVersion === t.currentVersionId;
  const sortable = useSortable({ id: t.id });
  const { setNodeRef, transform, transition, isDragging } = sortable;
  // Cells carry the slide (not the <tbody>: every browser transforms table cells).
  const rowRef = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    if (glow > 0) glowRow(rowRef.current);
  }, [glow]);
  const motion = { "--sort-transform": CSS.Translate.toString(transform) ?? "none", "--sort-transition": transition ?? "none" } as CSSProperties;
  return (
    <tbody ref={setNodeRef} style={motion} className="sortable-group" data-file-drop={trackTarget(t.id)}>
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
        <td className="px-4 py-2.5 font-mono text-sm text-subtle max-sm:pr-0 sm:pl-1">
          {selected ? (
            <>
              <Playing />
              <span className="sr-only">{number}, selected</span>
            </>
          ) : (
            number
          )}
        </td>
        <td className="min-w-0 px-4 py-2.5">
          {/* The name and its rename pencil (#137); another track's name still selects it. */}
          <TrackTitle
            songId={t.id}
            title={t.title}
            href={selected ? undefined : t.href}
            className={cx(
              selected
                ? cx("font-medium", !t.playable && "text-faint")
                : cx(
                    "underline underline-offset-4 hover:decoration-line-active",
                    t.playable ? "font-medium decoration-line-strong" : "text-faint decoration-line",
                  ),
            )}
            below={
              fileName && !t.playable ? undefined : t.withdrawn && liveVersion === t.currentVersionId ? (
                t.withdrawn
              ) : (
                <p className={cx("truncate text-xs", t.playable ? "text-subtle" : "text-faint")}>
                  <span className="sm:hidden">{t.version && `${t.version} · `}</span>
                  {t.sub}
                </p>
              )
            }
          />
          {t.status && <div className="mt-1 flex flex-wrap items-center gap-1.5 sm:hidden">{t.status}</div>}
          {status && <div className="mt-2">{status}</div>}
        </td>
        <td className={cx("px-4 py-2.5 font-mono text-sm", phoneCollapsed, version ? "text-subtle" : "text-faint")}>
          {version ?? "—"}
        </td>
        <td className={cx("px-4 py-2.5", phoneCollapsed)} data-testid="track-status">
          <span className="flex flex-wrap items-center gap-1.5">{t.status}</span>
        </td>
        <td className={cx("px-4 py-2.5 font-mono text-sm", phoneCollapsed, open ? "font-medium text-accent-text" : "text-subtle")}>
          {liveVersion ? (open === null ? "—" : open > 0 ? `${open} open` : 0) : ""}
        </td>
        <td className="py-2.5 pr-3">
          <div className="flex items-center justify-end gap-1">
            <span className="max-sm:hidden">
              {drop ? (
                // While files are dragged over the row, its Upload button says what a drop does (amber: design-system
                // exception for the length of the drag; red when refused). Not a button: the pointer is dragging.
                <span
                  data-testid="row-drop-label"
                  className={buttonClasses({
                    variant: drop.kind === "over" ? "primary" : "danger",
                    size: "sm",
                    className: "h-8 gap-1.5 px-3 text-xs",
                  })}
                >
                  {drop.kind === "over" && <UploadIcon />}
                  {drop.label}
                </span>
              ) : (
                uploadButton
              )}
            </span>
            {menu}
          </div>
          {hidden}
        </td>
      </tr>
      {requestsShown && (
        // Who asked for changes on this version, and a link to the open comments that say what (#292).
        <tr
          aria-label={`Change requests on ${t.title}`}
          className={cx(isDragging ? slotClass : selected && "bg-accent-surface shadow-[inset_3px_0_0_var(--primary)]")}
        >
          <td />
          {/* From TRK to the end on every screen (#297); on a wider one it lines up with the title (TRK is 3.5rem). */}
          <td colSpan={6} className="px-4 pb-3 sm:pl-18">
            <ChangeRequests
              projectId={projectId}
              songId={t.id}
              versionId={t.currentVersionId}
              versionNumber={t.currentVersionNumber}
              requests={t.requests}
              open={t.openComments}
            />
          </td>
        </tr>
      )}
    </tbody>
  );
}

/**
 * The track's current version label: the server's, until Make current (#90) changes it in the player, which doesn't
 * re-render the page. Fresh server data (a different `server` label) wins again.
 */
function useCurrentVersion(songId: string, server: string | null) {
  const [made, setMade] = useState<{ over: string | null; label: string } | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<CurrentVersionChange>).detail;
      if (d.songId === songId) setMade({ over: server, label: `v${d.versionNumber}` });
    };
    window.addEventListener(CURRENT_VERSION_EVENT, on);
    return () => window.removeEventListener(CURRENT_VERSION_EVENT, on);
  }, [songId, server]);
  return made && made.over === server ? made.label : server;
}
