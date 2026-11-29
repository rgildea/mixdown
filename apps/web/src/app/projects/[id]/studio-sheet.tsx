"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { Button, ErrorText, cx } from "@/components/ui";
import { gapAt, gapToIndex, moveItem, trackNumber } from "@/lib/project-rules";
import { GripIcon } from "@/components/grip-icon";
import { CURRENT_VERSION_EVENT, type CurrentVersionChange } from "@/components/mix-review";
import { useTrackActions, type TrackActionsProps } from "./track-actions";
import { TrackTitle } from "./track-title";

export type StudioSheetTrack = {
  id: string;
  title: string;
  href: string;
  /** "3:41 · 3 versions", or "No mix yet". */
  sub: string;
  playable: boolean;
  /** "v3" (current) or null. */
  version: string | null;
  comments: number;
  /** The review status cell and the change requests (#93), rendered on the server. */
  status: ReactNode;
  requests: ReactNode;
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

type Drag = { id: string; from: number; to: number; keyboard: boolean };
type Moved = { id: string; title: string; fromNumber: string; toNumber: string; previous: string[] };

/**
 * The studio's track sheet on the project page (#246, mockup A), between the player and the comments: every track in
 * order, the selected one highlighted. Another track's title selects it (`?song=<id>`, a page load, as on the client's
 * view), and the pencil beside every title renames it (#137). Each row has Upload vN and a ⋯ menu; on a phone, Upload
 * lives in the menu and the status moves under the title.
 *
 * Reorder (#261, approved mockup, no mode): every row has a drag handle. Only the handle drags (pointer events, so
 * mouse and touch alike; elsewhere a swipe still scrolls), and from the keyboard: Space picks the track up, the arrows
 * move it, Space drops, Escape cancels. A drop saves at once (PUT /api/projects/:id/order with the whole list, #72),
 * the numbers follow, and a short notice offers Undo. The database decides who may and refuses a stale list.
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
  const router = useRouter();
  const serverIds = tracks.map((t) => t.id);
  const serverKey = serverIds.join(",");
  // The order shown: ours from a drop until the server's (after router.refresh) differs from what it was then.
  const [local, setLocal] = useState<{ over: string; ids: string[] } | null>(null);
  const ids = local && local.over === serverKey ? local.ids : serverIds;
  const byId = new Map(tracks.map((t) => [t.id, t]));
  const selectedId = tracks[selected]?.id;

  const [drag, setDrag] = useState<Drag | null>(null);
  const [moved, setMoved] = useState<Moved | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [announce, setAnnounce] = useState("");
  const [saving, setSaving] = useState(false);
  // Busy until the refreshed page lands too, so a second drop starts from the server's new order (`local.over`).
  const [refreshing, startRefresh] = useTransition();
  const busy = saving || refreshing;
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  const handles = useRef(new Map<string, HTMLButtonElement>());
  const helpId = useId();

  // The notice goes after a while; a new move replaces it.
  useEffect(() => {
    if (!moved) return;
    const t = setTimeout(() => setMoved(null), 10_000);
    return () => clearTimeout(t);
  }, [moved]);

  async function save(next: string[], onSaved: () => void) {
    setLocal({ over: serverKey, ids: next });
    setSaving(true);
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
    setSaving(false);
    if (!r.ok) {
      setLocal(null);
      setMoved(null);
      setError(r.error);
      setAnnounce(r.error);
      return;
    }
    onSaved();
    startRefresh(() => router.refresh());
  }

  function commit(d: Drag) {
    setDrag(null);
    if (d.to === d.from) {
      if (d.keyboard) setAnnounce(`${byId.get(d.id)?.title} stays at ${trackNumber(d.from)}.`);
      return;
    }
    const previous = ids;
    const next = moveItem(ids, d.from, d.to);
    const title = byId.get(d.id)?.title ?? "";
    void save(next, () => {
      setMoved({ id: d.id, title, fromNumber: trackNumber(d.from), toNumber: trackNumber(d.to), previous });
      setAnnounce(`Moved ${title} to ${trackNumber(d.to)}.`);
    });
    // The row moved in the page; keep the keyboard on its handle.
    if (d.keyboard) requestAnimationFrame(() => handles.current.get(d.id)?.focus());
  }

  function undo() {
    if (!moved || busy) return;
    const { previous, title } = moved;
    void save(previous, () => {
      setMoved(null);
      setAnnounce(`Moved ${title} back.`);
    });
  }

  // Pointer drag: the gap under the pointer, from the rows' midpoints, read fresh on every move (the page may scroll).
  function gapUnder(y: number) {
    const rows = Array.from(bodyRef.current?.querySelectorAll<HTMLElement>("tr[data-track-row]") ?? []);
    return gapAt(
      y,
      rows.map((r) => {
        const b = r.getBoundingClientRect();
        return b.top + b.height / 2;
      }),
    );
  }

  const handleProps = (id: string, index: number) => ({
    ref: (el: HTMLButtonElement | null) => {
      if (el) handles.current.set(id, el);
      else handles.current.delete(id);
    },
    onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0 || busy || ids.length < 2) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      setMoved(null);
      setError(null);
      setDrag({ id, from: index, to: index, keyboard: false });
    },
    onPointerMove: (e: ReactPointerEvent<HTMLButtonElement>) => {
      if (!drag || drag.keyboard || drag.id !== id) return;
      const to = gapToIndex(drag.from, gapUnder(e.clientY), ids.length);
      if (to !== drag.to) setDrag({ ...drag, to });
    },
    onPointerUp: () => {
      if (drag && !drag.keyboard && drag.id === id) commit(drag);
    },
    onPointerCancel: () => {
      if (drag && !drag.keyboard) setDrag(null);
    },
    onKeyDown: (e: ReactKeyboardEvent<HTMLButtonElement>) => {
      const title = byId.get(id)?.title;
      const picked = drag?.keyboard && drag.id === id ? drag : null;
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        if (picked) commit(picked);
        else if (!busy && ids.length > 1) {
          setMoved(null);
          setError(null);
          setDrag({ id, from: index, to: index, keyboard: true });
          setAnnounce(`Picked up ${title}, track ${trackNumber(index)}. Arrow keys move it, Space drops it, Escape cancels.`);
        }
      } else if (picked && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        e.preventDefault();
        const to = Math.min(Math.max(picked.to + (e.key === "ArrowUp" ? -1 : 1), 0), ids.length - 1);
        setDrag({ ...picked, to });
        setAnnounce(`${title}: ${trackNumber(to)} of ${trackNumber(ids.length - 1)}.`);
      } else if (picked && e.key === "Escape") {
        e.preventDefault();
        setDrag(null);
        setAnnounce(`${title} stays at ${trackNumber(picked.from)}.`);
      }
    },
    onBlur: () => {
      if (drag?.keyboard && drag.id === id) setDrag(null);
    },
  });

  // Where the dragged track would land: a line above the row at `to` (or below it, when moving down).
  const lineAt = drag && drag.to !== drag.from ? { index: drag.to, below: drag.to > drag.from } : null;
  // The rows as they'd look after the drop, without moving the dragged row: the line marks the spot.
  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-hidden rounded-card border border-line bg-surface">
        <table className="w-full table-fixed border-collapse text-left" aria-label="Tracks">
          <thead className="bg-surface-sunken font-mono text-xs text-faint">
            <tr className="border-b border-line">
              <th scope="col" className="w-10 py-2 pl-3 font-normal max-sm:w-8 max-sm:pl-2">
                <span className="sr-only">Move</span>
              </th>
              <th scope="col" className="w-14 px-4 py-2 font-normal max-sm:w-11 max-sm:pr-0 sm:pl-1">TRK</th>
              <th scope="col" className="px-4 py-2 font-normal">TITLE</th>
              <th scope="col" className="w-20 px-4 py-2 font-normal max-sm:hidden">VERSION</th>
              <th scope="col" className="w-[230px] px-4 py-2 font-normal max-sm:hidden">STATUS</th>
              <th scope="col" className="w-20 px-4 py-2 font-normal max-sm:hidden">CMTS</th>
              <th scope="col" className="w-[148px] py-2 pr-3 font-normal max-sm:w-12">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody ref={bodyRef}>
            {ids.map((id, i) => {
              const t = byId.get(id);
              if (!t) return null;
              return (
                <TrackRow
                  key={id}
                  projectId={projectId}
                  track={t}
                  number={trackNumber(i)}
                  selected={id === selectedId}
                  dragging={drag?.id === id}
                  line={lineAt?.index === i ? (lineAt.below ? "below" : "above") : null}
                  movedFrom={moved?.id === id ? moved.fromNumber : null}
                  handle={
                    <button
                      type="button"
                      aria-label={`Move ${t.title}`}
                      aria-describedby={helpId}
                      aria-pressed={drag?.keyboard && drag.id === id ? true : undefined}
                      // Not `disabled` while saving: that would drop the keyboard's focus. The handlers ignore input meanwhile.
                      aria-disabled={busy || undefined}
                      className={cx(
                        "inline-flex h-8 w-6 touch-none items-center justify-center rounded-control text-faint hover:text-foreground focus-visible:text-foreground aria-disabled:opacity-60",
                        drag?.id === id ? "cursor-grabbing text-foreground" : "cursor-grab",
                      )}
                      {...handleProps(id, i)}
                    >
                      <GripIcon />
                    </button>
                  }
                />
              );
            })}
          </tbody>
        </table>
        {footer && <div className="border-t border-line-strong px-4 py-3">{footer}</div>}
      </div>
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

function TrackRow({
  projectId,
  track: t,
  number,
  selected,
  dragging,
  line,
  movedFrom,
  handle,
}: {
  projectId: string;
  track: StudioSheetTrack;
  number: string;
  selected: boolean;
  dragging: boolean;
  line: "above" | "below" | null;
  movedFrom: string | null;
  handle: ReactNode;
}) {
  const { uploadButton, menu, status, hidden } = useTrackActions({ projectId, songId: t.id, title: t.title, ...t.actions });
  const version = useCurrentVersion(t.id, t.version);
  return (
    <>
      <tr
        aria-label={t.title}
        aria-current={selected ? "true" : undefined}
        data-track-row=""
        className={cx(
          "border-t border-line align-middle first:border-t-0",
          selected && "bg-accent-surface",
          dragging && "relative z-10 bg-surface-raised outline outline-1 -outline-offset-1 outline-line-strong",
        )}
        style={{ boxShadow: rowShadow(selected, line) }}
      >
        <td className="py-2.5 pl-3 max-sm:pl-2">{handle}</td>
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
              <p className={cx("truncate text-xs", t.playable ? "text-subtle" : "text-faint")}>
                <span className="sm:hidden">{t.version && `${t.version} · `}</span>
                {t.sub}
              </p>
            }
          />
          {movedFrom && <p className="text-xs text-accent-text">Moved from {movedFrom}</p>}
          {t.status && <div className="mt-1 flex flex-wrap items-center gap-1.5 sm:hidden">{t.status}</div>}
          {status && <div className="mt-2">{status}</div>}
        </td>
        <td className={cx("px-4 py-2.5 font-mono text-sm max-sm:hidden", version ? "text-subtle" : "text-faint")}>
          {version ?? "—"}
        </td>
        <td className="px-4 py-2.5 max-sm:hidden" data-testid="track-status">
          <span className="flex flex-wrap items-center gap-1.5">{t.status}</span>
        </td>
        <td className="px-4 py-2.5 font-mono text-sm text-subtle max-sm:hidden">{t.playable ? t.comments : ""}</td>
        <td className="py-2.5 pr-3">
          <div className="flex items-center justify-end gap-1">
            <span className="max-sm:hidden">{uploadButton}</span>
            {menu}
          </div>
          {hidden}
        </td>
      </tr>
      {t.requests && (
        // What the client asked to change on this version (#93 option A): a to-do list per track.
        <tr aria-label={`Change requests on ${t.title}`} className={cx(selected && "bg-accent-surface shadow-[inset_3px_0_0_var(--primary)]")}>
          <td />
          <td className="max-sm:hidden" />
          <td colSpan={5} className="px-4 pb-3">
            {t.requests}
          </td>
        </tr>
      )}
    </>
  );
}

/** The selected row's amber edge, and the drop line above or below a row while a track is dragged (#261). */
function rowShadow(selected: boolean, line: "above" | "below" | null): string | undefined {
  const parts = [
    selected && "inset 3px 0 0 var(--primary)",
    line === "above" && "inset 0 2px 0 var(--primary)",
    line === "below" && "inset 0 -2px 0 var(--primary)",
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : undefined;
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
