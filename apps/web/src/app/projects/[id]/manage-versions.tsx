"use client";

import { useCallback, useEffect, useId, useRef, useState, useTransition, type CSSProperties, type ReactNode } from "react";
import { DndContext, DragOverlay, closestCenter, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useRouter } from "next/navigation";
import { Button, ErrorText, Input, cx } from "@/components/ui";
import { CurrentTag } from "@/components/version-switcher";
import { GripIcon } from "@/components/grip-icon";
import { LocalDate } from "@/components/local-date";
import { CURRENT_VERSION_EVENT, MANAGE_VERSIONS_EVENT, type CurrentVersionChange } from "@/components/mix-review";
import { moveItem } from "@/lib/project-rules";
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
import { VERSION_NAME_MAX, pickerOrder, versionNameError } from "@/lib/version-rules";
import { currentAfterDelete, deleteBlocker, type DeleteVersionResult } from "@/lib/version-delete-rules";

export type ManagedVersion = {
  id: string;
  version_number: number;
  position: number;
  name: string;
  original_filename: string;
  created_at: string;
  comments: number;
  reviewed: boolean;
};

const TrashIcon = () => (
  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2.5 4.5h11M6.5 4.5V3h3v1.5M4 4.5l.7 8.5h6.6l.7-8.5M6.8 7v4M9.2 7v4" />
  </svg>
);

const StarIcon = ({ filled }: { filled: boolean }) => (
  <svg width="17" height="17" viewBox="0 0 16 16" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" aria-hidden="true">
    <path d="M8 1.8l1.85 3.85 4.2.55-3.07 2.9.78 4.15L8 11.2l-3.76 2.05.78-4.15-3.07-2.9 4.2-.55z" />
  </svg>
);

type Result = { ok: true } | { ok: false; error: string };

async function send(url: string, method: "PUT" | "POST" | "PATCH", body: unknown): Promise<Result> {
  try {
    const res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return (await res.json()) as Result;
  } catch {
    return { ok: false, error: "Couldn't reach the server. Try again." };
  }
}

/**
 * Manage versions (#138, #248, #131, approved mockup): a track's versions in the picker's order, top first, each with its
 * name in a text field (the file name and date under it, for the studio only), a Current tag, and a trash icon.
 *
 * Rename (#131), reorder and make current (#248) are edits the dialog holds until Save: type a new name, drag a row's handle
 * (the row lifts and an empty slot moves through the list, see `sortable.tsx`; from the keyboard Space picks it up, the
 * arrows move it, Space drops, Escape cancels), or press an outlined star to make that version current. Save sends each changed name (PATCH /api/mixes/:id),
 * then the whole order (PUT /api/songs/:id/order), then the new current version (POST /api/songs/:id/current-version);
 * Cancel or Escape drops the edits. The
 * database decides who may and refuses a stale list.
 *
 * Delete stays immediate (#138): the icon is disabled with the reason beside it when the database would refuse the
 * delete (comments, a review, the only version), and a plain confirm names the version and what becomes current.
 * Opened from the track's ⋯ menu or the version picker through a window event, and rendered by the page outside the
 * player.
 */
export function ManageVersionsDialog({
  songId,
  title,
  versions,
  currentId: serverCurrentId,
}: {
  songId: string;
  title: string;
  versions: ManagedVersion[];
  currentId: string | null;
}) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  // True while a row is lifted (and a moment after), so Escape cancels the drag, not the dialog.
  const dragging = useRef(false);
  const sensors = useReorderSensors();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [glow, setGlow] = useState<{ id: string; n: number } | null>(null);
  const [confirming, setConfirming] = useState<ManagedVersion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [announce, setAnnounce] = useState("");
  const [pending, start] = useTransition();
  const headingId = useId();
  const helpId = useId();
  const byId = new Map(versions.map((v) => [v.id, v]));

  // Make current in the player (#90) doesn't re-render the page: hear about it, as the track sheet does.
  const [made, setMade] = useState<{ over: string | null; number: number } | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<CurrentVersionChange>).detail;
      if (d.songId === songId) setMade({ over: serverCurrentId, number: d.versionNumber });
    };
    window.addEventListener(CURRENT_VERSION_EVENT, on);
    return () => window.removeEventListener(CURRENT_VERSION_EVENT, on);
  }, [songId, serverCurrentId]);
  const madeId = made && made.over === serverCurrentId ? versions.find((v) => v.version_number === made.number)?.id : undefined;
  const savedCurrentId = madeId ?? serverCurrentId;

  // The saved order, and the edits made since the dialog opened (kept until Save or Cancel).
  const savedIds = pickerOrder(versions).map((v) => v.id);
  type Draft = { ids: string[]; currentId: string | null; names: Record<string, string> };
  const [draft, setDraft] = useState<Draft | null>(null);
  // A version deleted meanwhile leaves the draft; one uploaded meanwhile (another tab, then a refresh) shows up on top,
  // where uploads land. A list that is still stale on Save is refused by the server ("The version list changed").
  const ids = draft ? [...savedIds.filter((id) => !draft.ids.includes(id)), ...draft.ids.filter((id) => byId.has(id))] : savedIds;
  const draftCurrent = draft?.currentId && byId.has(draft.currentId) ? draft.currentId : savedCurrentId;
  const orderChanged = draft !== null && ids.join(",") !== savedIds.join(",");
  const currentChanged = draftCurrent !== savedCurrentId && draftCurrent !== null;
  // Names as typed; a name is changed when its trimmed text differs from the saved one.
  const names = draft?.names ?? {};
  const nameOf = (v: ManagedVersion) => names[v.id] ?? v.name;
  const renamed = versions.filter((v) => names[v.id] !== undefined && names[v.id].trim() !== v.name);
  const nameErrors = new Map(
    versions.flatMap((v) => {
      const e = names[v.id] === undefined ? null : versionNameError(names[v.id])?.error;
      return e ? [[v.id, e] as const] : [];
    }),
  );

  const edit = (patch: Partial<Draft>) => setDraft({ ids, currentId: draftCurrent, names, ...patch });

  const open = useCallback(() => {
    setConfirming(null);
    setError(null);
    setNotice(null);
    setDraft(null);
    dialogRef.current?.showModal();
  }, []);

  // The version picker lives in the player, away from this dialog: it asks through a window event.
  useEffect(() => {
    const on = (e: Event) => {
      if ((e as CustomEvent<{ songId: string }>).detail?.songId === songId) open();
    };
    window.addEventListener(MANAGE_VERSIONS_EVENT, on);
    return () => window.removeEventListener(MANAGE_VERSIONS_EVENT, on);
  }, [songId, open]);

  function close() {
    if (pending) return;
    setDraft(null);
    dialogRef.current?.close();
  }

  function save() {
    if (pending) return;
    if (nameErrors.size > 0) return setError("Fix the highlighted name first.");
    if (renamed.length === 0 && !orderChanged && !currentChanged) return close();
    const order = ids;
    const current = draftCurrent;
    const renames = renamed.map((v) => ({ id: v.id, name: names[v.id].trim() }));
    start(async () => {
      setError(null);
      // Each step that worked stays saved; say so when a later one fails, and refresh so the dialog shows it.
      let saved = false;
      const fail = (message: string) => {
        setError(saved ? `Some changes are saved, but: ${message}` : message);
        if (saved) router.refresh();
      };
      for (const { id, name } of renames) {
        const r = await send(`/api/mixes/${id}`, "PATCH", { name });
        if (!r.ok) return fail(r.error);
        saved = true;
      }
      if (orderChanged) {
        const r = await send(`/api/songs/${songId}/order`, "PUT", { versionIds: order });
        if (!r.ok) return fail(r.error);
        saved = true;
      }
      if (currentChanged && current) {
        const r = await send(`/api/songs/${songId}/current-version`, "POST", { versionId: current });
        if (!r.ok) return fail(r.error);
        const v = byId.get(current);
        if (v) {
          window.dispatchEvent(
            new CustomEvent<CurrentVersionChange>(CURRENT_VERSION_EVENT, { detail: { songId, versionId: v.id, versionNumber: v.version_number } }),
          );
        }
      }
      setDraft(null);
      dialogRef.current?.close();
      router.refresh();
    });
  }

  function remove(v: ManagedVersion) {
    if (pending) return;
    start(async () => {
      setError(null);
      let r: DeleteVersionResult;
      try {
        const res = await fetch(`/api/mixes/${v.id}`, { method: "DELETE", headers: { "content-type": "application/json" } });
        r = (await res.json()) as DeleteVersionResult;
      } catch {
        r = { ok: false, error: "Couldn't reach the server. Try again." };
      }
      if (!r.ok) return setError(r.error);
      setConfirming(null);
      setNotice(
        r.storageFailed
          ? `Deleted v${v.version_number}. Its audio file couldn't be removed from storage yet. Nobody can reach it, and it'll be cleaned up later.`
          : `Deleted v${v.version_number}.`,
      );
      router.refresh();
    });
  }

  // ---------- Reorder: the same lift and slot as the track sheet (#261), but a drop only edits the draft ----------
  const label = (id: string) => `v${byId.get(id)?.version_number ?? ""}`;
  const place = (id: string) => String(ids.indexOf(id) + 1);

  function endDrag() {
    setActiveId(null);
    requestAnimationFrame(() => (dragging.current = false));
  }

  function drop({ active, over }: DragEndEvent) {
    endDrag();
    if (!over || active.id === over.id || pending) return;
    const id = String(active.id);
    const from = ids.indexOf(id);
    const to = ids.indexOf(String(over.id));
    if (from < 0 || to < 0) return;
    edit({ ids: moveItem(ids, from, to) });
    setGlow((g) => ({ id, n: (g?.n ?? 0) + 1 }));
    setAnnounce(`Moved ${label(id)} to ${to + 1} of ${ids.length}. Save to keep it.`);
  }
  const next = confirming ? currentAfterDelete(versions, confirming.id, savedCurrentId) : null;
  const was = currentChanged && savedCurrentId ? byId.get(savedCurrentId) : undefined;
  const becoming = currentChanged && draftCurrent ? byId.get(draftCurrent) : undefined;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={headingId}
      onCancel={(e) => {
        e.preventDefault();
        if (pending || dragging.current) return;
        if (confirming) {
          setConfirming(null);
          setError(null);
        } else close();
      }}
      className={cx(
        "m-auto max-w-[calc(100%-2rem)] rounded-card border border-line-strong bg-surface-raised p-5 text-foreground shadow-popover backdrop:bg-scrim max-sm:mb-0 max-sm:w-full max-sm:max-w-full max-sm:rounded-b-none",
        confirming ? "w-[460px]" : "w-[680px]",
      )}
    >
      {confirming ? (
        <div className="flex flex-col gap-3.5">
          <h2 id={headingId} className="text-heading font-semibold">
            Delete v{confirming.version_number}?
          </h2>
          <p className="text-muted">
            Its audio is removed from Mixdown and it leaves the version list for you and your client.{" "}
            {next && (confirming.id === savedCurrentId || !versions.some((v) => v.id === savedCurrentId)
              ? `v${next.version_number} becomes current.`
              : `v${next.version_number} stays current.`)}{" "}
            This can&apos;t be undone.
          </p>
          <p className="font-mono text-xs break-words text-subtle">
            {confirming.original_filename} · <LocalDate iso={confirming.created_at} /> · no comments, no reviews
          </p>
          {error && <ErrorText>{error}</ErrorText>}
          <div className="flex justify-end gap-3 max-sm:flex-col-reverse">
            <Button
              onClick={() => {
                setConfirming(null);
                setError(null);
              }}
              disabled={pending}
              className="max-sm:w-full"
            >
              Cancel
            </Button>
            <Button variant="danger" onClick={() => remove(confirming)} disabled={pending} className="max-sm:w-full">
              {pending ? "Deleting…" : `Delete v${confirming.version_number}`}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3.5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 id={headingId} className="text-heading font-semibold">
              Versions of {title}
            </h2>
            <p className="text-sm text-subtle">
              <span aria-hidden="true">☆</span> makes a version current · drag <span aria-hidden="true">⠿</span> to reorder
            </p>
          </div>
          <p className="-mt-2 text-sm text-muted">Names are what your client sees. The file name stays as uploaded, for you only.</p>
          {notice && (
            <p role="status" className="text-sm text-muted">
              {notice}
            </p>
          )}
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            modifiers={reorderModifiers}
            accessibility={{
              announcements: reorderAnnouncements(label, place, String(ids.length)),
              screenReaderInstructions: { draggable: "Drag to change the order, or press Space, then the arrow keys, then Space again. Save keeps it." },
            }}
            onDragStart={(e) => {
              dragging.current = true;
              setActiveId(String(e.active.id));
            }}
            onDragCancel={endDrag}
            onDragEnd={drop}
          >
          <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          <ul aria-label={`Versions of ${title}`} className="overflow-hidden rounded-card border border-line">
            {ids.map((id) => {
              const v = byId.get(id);
              if (!v) return null;
              const why = deleteBlocker(v, versions.length);
              const isCurrent = id === draftCurrent;
              const status = (
                <>
                  {isCurrent && <CurrentTag />}
                  {isCurrent && was && <span className="text-xs text-accent-text">Was v{was.version_number}</span>}
                  {why && <span className="text-xs text-subtle">{why}</span>}
                </>
              );
              return (
                <SortableRow key={id} id={id} glow={glow?.id === id ? glow.n : 0} label={`v${v.version_number}`}>
                  {(sortable, lifted) => (
                  <DragHandle
                    label={`Move v${v.version_number}`}
                    sortable={sortable}
                    busy={pending || ids.length < 2}
                    lifted={lifted}
                    describedBy={helpId}
                    className="mt-0.5"
                  />
                  )}
                  <button
                    type="button"
                    aria-label={isCurrent ? `v${v.version_number} is current` : `Make v${v.version_number} current`}
                    aria-pressed={isCurrent}
                    disabled={pending}
                    onClick={() => {
                      if (isCurrent) return;
                      edit({ currentId: id });
                      setAnnounce(`v${v.version_number} becomes current on Save.`);
                    }}
                    className={cx(
                      "mt-0.5 inline-flex size-8 items-center justify-center rounded-control",
                      isCurrent ? "cursor-default text-primary" : "cursor-pointer text-faint hover:bg-surface hover:text-foreground",
                    )}
                  >
                    <StarIcon filled={isCurrent} />
                  </button>
                  <span className="pt-2 font-mono font-medium text-accent-text">v{v.version_number}</span>
                  {/* On a phone the name gets its own line under the row's controls. */}
                  <span className="min-w-0 max-sm:order-1 max-sm:col-span-full">
                    <Input
                      aria-label={`Name of v${v.version_number}`}
                      aria-invalid={nameErrors.has(id) || undefined}
                      aria-describedby={`${helpId}-${id}`}
                      value={nameOf(v)}
                      maxLength={VERSION_NAME_MAX * 2}
                      disabled={pending}
                      onChange={(e) => edit({ names: { ...names, [id]: e.target.value } })}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          save();
                        }
                      }}
                      className="w-full text-sm"
                    />
                    <span id={`${helpId}-${id}`} className="mt-1 block truncate font-mono text-xs text-faint">
                      {nameErrors.has(id) ? (
                        <span className="font-sans text-danger">{nameErrors.get(id)}</span>
                      ) : (
                        <>
                          {v.original_filename} · <LocalDate iso={v.created_at} />
                        </>
                      )}
                    </span>
                  </span>
                  <span className="flex flex-col items-start gap-1 pt-2 max-sm:flex-row max-sm:flex-wrap max-sm:items-center">{status}</span>
                  <button
                    type="button"
                    disabled={why !== null || pending}
                    title={why ?? `Delete v${v.version_number}`}
                    aria-label={`Delete v${v.version_number}`}
                    onClick={() => {
                      setNotice(null);
                      setError(null);
                      setConfirming(v);
                    }}
                    className="mt-0.5 inline-flex size-8 cursor-pointer items-center justify-center justify-self-end rounded-control text-danger hover:bg-surface hover:ring-1 hover:ring-danger-line hover:ring-inset disabled:cursor-default disabled:text-faint disabled:opacity-60 disabled:hover:bg-transparent disabled:hover:ring-0"
                  >
                    <TrashIcon />
                  </button>
                </SortableRow>
              );
            })}
          </ul>
          </SortableContext>
          <DragOverlay dropAnimation={reorderDropAnimation}>
            {activeId && byId.get(activeId) ? (
              <LiftedVersion v={byId.get(activeId)!} name={nameOf(byId.get(activeId)!)} current={activeId === draftCurrent} />
            ) : null}
          </DragOverlay>
          </DndContext>
          <p id={helpId} className="sr-only">
            Drag to change the order, or press Space, then the arrow keys, then Space again. Save keeps it.
          </p>
          <p aria-live="assertive" className="sr-only">
            {announce}
          </p>
          {becoming && (
            <p className="border-l-2 border-primary pl-2.5 text-sm text-muted">
              On Save, v{becoming.version_number} becomes current: your client&apos;s link opens it, and approvals count for it.
            </p>
          )}
          <p className="border-l-2 border-line-strong pl-2.5 text-sm text-subtle">
            A version can be deleted until someone comments on it or reviews it. To remove one that has, delete the track.
          </p>
          {error && <ErrorText>{error}</ErrorText>}
          <div className="flex justify-end gap-3 max-sm:flex-col-reverse">
            <Button onClick={close} disabled={pending} className="max-sm:w-full">
              Cancel
            </Button>
            <Button variant="primary" onClick={save} disabled={pending} className="max-sm:w-full">
              {pending && (renamed.length > 0 || orderChanged || currentChanged) ? "Saving…" : "Save"}
            </Button>
          </div>
        </div>
      )}
    </dialog>
  );
}

/**
 * A version's row in the list, sortable (#248): its first child is the drag handle (given the sortable), the rest are
 * the row's cells. While lifted it stays as an empty slot of the same height.
 */
function SortableRow({
  id,
  label,
  glow,
  children,
}: {
  id: string;
  label: string;
  glow: number;
  children: [(sortable: ReturnType<typeof useSortable>, lifted: boolean) => ReactNode, ...ReactNode[]];
}) {
  const sortable = useSortable({ id });
  const { setNodeRef, transform, transition, isDragging } = sortable;
  const ref = useRef<HTMLLIElement | null>(null);
  useEffect(() => {
    if (glow > 0) glowRow(ref.current);
  }, [glow]);
  const [handle, ...cells] = children;
  const style: CSSProperties = { transform: CSS.Translate.toString(transform), transition };
  return (
    <li
      ref={(el) => {
        ref.current = el;
        setNodeRef(el);
      }}
      data-version-row
      aria-label={label}
      style={style}
      className={cx(
        "grid grid-cols-[1.5rem_2rem_2.5rem_1fr_9rem_2.25rem] items-start gap-x-2.5 border-t border-line bg-surface-raised px-3 py-2.5 first:border-t-0 max-sm:grid-cols-[1.5rem_2rem_auto_1fr_2.25rem] max-sm:gap-y-2",
        isDragging && slotClass,
      )}
    >
      {handle(sortable, isDragging)}
      {cells}
    </li>
  );
}

/** The lifted version while it's dragged: its handle, number, name and Current tag, on a raised card. */
function LiftedVersion({ v, name, current }: { v: ManagedVersion; name: string; current: boolean }) {
  return (
    <div data-lifted className={cx("flex items-center gap-2.5 px-3 py-2.5", liftedClass)}>
      <span className="inline-flex h-8 w-6 items-center justify-center text-accent-text">
        <GripIcon />
      </span>
      <span className="font-mono font-medium text-accent-text">v{v.version_number}</span>
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {current && <CurrentTag />}
    </div>
  );
}
