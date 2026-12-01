"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { DropFeedback, takeHandedOver, useFileDrop, type FileDrag } from "@/components/file-drop";
import { checkPickedFile, isBusy } from "@/components/mix-upload";
import { Alert, Button, cx } from "@/components/ui";
import { UploadIcon } from "@/components/upload-icon";
import { readAudioTags } from "@/lib/audio-tags";
import { displayedTitle } from "@/lib/tag-rules";
import { compareFileNames, leftOutReason } from "@/lib/track-file-rules";
import {
  cancelledNotice,
  dropBadge,
  newTracksLabel,
  pendingLine,
  refusedMessage,
  rowDropState,
  type PendingNew,
  type RowDrop,
} from "@/lib/drop-rules";
import { useProjectUploads, type NewTrack } from "./track-uploads";

/** A track as a drop on its row needs it: its title and the version the next upload becomes. */
export type DropTrack = { id: string; title: string; nextVersion: number };

type Ctx = {
  drag: FileDrag | null;
  /** What a drop on this track's row would do, while files are dragged over it. */
  row: (songId: string) => RowDrop | null;
  adding: number;
  leftOut: { name: string; reason: string }[];
  error: string | null;
  pending: PendingNew;
  cancelling: boolean;
  cancelAll: () => void;
  /** What Cancel all did (#344), until the next drag. */
  notice: { text: string; tone: "quiet" | "danger" } | null;
};

const DropContext = createContext<Ctx | null>(null);

/** The `data-file-drop` value of a track row (#329). */
export const trackTarget = (songId: string) => `track:${songId}`;

/**
 * Files dropped on a project page (#329, mockup A). Dropped on a track row, one file becomes that track's next version
 * (the same upload as its Upload vN button); several are refused with a message. Dropped anywhere else (header, player,
 * comments), each file becomes a new track at the end, titled from its title tag, else its file name (title tag only:
 * the project has its artist, and new tracks go at the end whatever their track number tags say, #253), made at once
 * and uploaded up to 3 at a time (#338) with progress in its row (`TrackUploads.addTracks`). Files dropped on this project's row
 * on the Projects page arrive here too. While files are dragged, the page's edge (amber for new tracks, grey over a
 * row), the row, and a badge by the pointer say what a drop does. Studio members only: the page authorizes itself, and
 * the actions it calls check membership again.
 */
export function ProjectDrop({ projectId, tracks, children }: { projectId: string; tracks: DropTrack[]; children: ReactNode }) {
  const uploads = useProjectUploads();
  const [adding, setAdding] = useState(0);
  const [leftOut, setLeftOut] = useState<{ name: string; reason: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [notice, setNotice] = useState<Ctx["notice"]>(null);
  const byId = new Map(tracks.map((t) => [t.id, t]));
  const trackOf = (target: string | null) => (target?.startsWith("track:") ? (byId.get(target.slice(6)) ?? null) : null);
  const busyRow = (songId: string) => {
    const u = uploads?.get(songId);
    return !!u && (isBusy(u.phase) || u.queued === true);
  };
  const nextFor = (t: DropTrack) => Math.max(t.nextVersion, uploads?.get(t.id).floor ?? 0);

  async function addNew(files: File[]) {
    if (!uploads) return;
    setError(null);
    setLeftOut([]);
    const checked = await Promise.all(
      files.map(async (file) => {
        const err = await checkPickedFile(file);
        return { file, err, tags: err ? {} : await readAudioTags(file) };
      }),
    );
    setLeftOut(checked.flatMap((c) => (c.err ? [{ name: c.file.name, reason: leftOutReason(c.err) }] : [])));
    const fresh: NewTrack[] = checked
      .filter((c) => !c.err)
      .sort((a, b) => compareFileNames(a.file.name, b.file.name))
      .map((c) => ({ file: c.file, title: displayedTitle(c.file.name, c.tags.title, null).title }));
    await add(fresh);
  }

  async function add(fresh: NewTrack[]) {
    if (!uploads) return;
    // Counted per drop: drops overlap, and the notice stays until the last one's tracks are made.
    const k = fresh.length;
    setAdding((n) => n + k);
    const r = k > 0 ? await uploads.addTracks(projectId, fresh) : { added: 0, error: null };
    setAdding((n) => n - k);
    if (r.error) setError(r.added > 0 ? `Added ${r.added} of ${fresh.length} tracks. ${r.error}` : r.error);
  }

  async function cancelAll() {
    if (!uploads || cancelling) return;
    setCancelling(true);
    setNotice(null);
    const r = await uploads.cancelAll();
    setCancelling(false);
    if (r.cancelled > 0) setNotice(cancelledNotice(r.cancelled, r.notRemoved));
  }

  async function onDrop(files: File[], target: string | null) {
    if (!uploads) return;
    const t = trackOf(target);
    if (!t) return addNew(files);
    setLeftOut([]);
    if (busyRow(t.id)) return setError(`${t.title} is still uploading. Drop the file again when it's done.`);
    if (files.length > 1) return setError(refusedMessage(t.title, files.length));
    const f = files[0];
    const err = await checkPickedFile(f);
    if (err) return setError(`${f.name}: ${err}`);
    setError(null);
    uploads.send(projectId, t.id, f, nextFor(t));
  }

  // Files dropped on this project's row on the Projects page (#329, 328-drop-a-row) come with the page, as do Add
  // track's several files, already checked and titled by the engineer (329-phone).
  useEffect(() => {
    // Taken once (a second mount in development finds none).
    const handed = takeHandedOver(projectId);
    if (handed) {
      const { files, titles } = handed;
      queueMicrotask(() => void (titles ? add(files.map((file, i) => ({ file, title: titles[i] }))) : addNew(files)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival
  }, [projectId]);

  const drag = useFileDrop({ enabled: uploads !== null, onDrop: (files, target) => void onDrop(files, target) });
  // A message stays until the next drag (set while rendering, as React suggests for state that follows other state).
  const dragging = drag !== null;
  const [wasDragging, setWasDragging] = useState(false);
  if (dragging !== wasDragging) {
    setWasDragging(dragging);
    if (dragging) {
      setError(null);
      setLeftOut([]);
      setNotice(null);
    }
  }

  const over = trackOf(drag?.target ?? null);
  const row = (songId: string): RowDrop | null =>
    drag && over?.id === songId ? rowDropState({ count: drag.count, busy: busyRow(songId), nextVersion: nextFor(over) }) : null;
  const overState = over ? row(over.id) : null;

  return (
    <DropContext.Provider
      value={{
        drag,
        row,
        adding,
        leftOut,
        error,
        pending: uploads?.pending ?? { uploading: 0, waiting: 0, failed: 0 },
        cancelling,
        cancelAll: () => void cancelAll(),
        notice,
      }}
    >
      <DropFeedback
        drag={drag}
        onTarget={over !== null}
        refused={overState?.kind === "refused"}
        badge={dropBadge(drag?.count ?? null, over && overState ? { title: over.title, state: overState } : null)}
      />
      {children}
    </DropContext.Provider>
  );
}

/** What a drop on this track's row would do while files are dragged over it, or null. */
export function useRowDrop(songId: string): RowDrop | null {
  return useContext(DropContext)?.row(songId) ?? null;
}

/**
 * Where new tracks land, at the end of the track sheet (or under a single's player), while files are dragged: amber
 * while a drop adds them ("Drop to add 3 new tracks at the end"), quiet while the pointer is over a row.
 */
export function NewTracksSlot({ rows }: { rows: boolean }) {
  const drag = useContext(DropContext)?.drag ?? null;
  if (!drag) return null;
  if (drag.target !== null)
    return (
      <div className="border-t border-dashed border-line-active px-4 py-3 text-sm text-subtle" data-testid="new-tracks-slot">
        New tracks go here
      </div>
    );
  return (
    <div
      data-testid="new-tracks-slot"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-card border-2 border-dashed border-primary bg-accent-surface px-4 py-3"
    >
      <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-surface text-accent-text ring-1 ring-accent-line ring-inset">
        <UploadIcon />
      </span>
      <span className="font-medium">Drop to add {newTracksLabel(drag.count)} at the end</span>
      {rows && <span className="text-sm text-subtle">or drop one file on a track for its next version</span>}
    </div>
  );
}

/**
 * What the last drop did that the rows don't show: tracks being added, files left out, or why it was refused. While new
 * tracks from dropped files are still going up, a line counts them with Cancel all (#344, mockup A), and afterwards a
 * note says what it cancelled.
 */
export function DropNotices({ className }: { className?: string }) {
  const ctx = useContext(DropContext);
  const line = ctx ? pendingLine(ctx.pending) : null;
  if (!ctx || (ctx.adding === 0 && ctx.leftOut.length === 0 && !ctx.error && !line && !ctx.notice && !ctx.cancelling)) return null;
  return (
    <div className={cx("flex flex-col gap-2", className)}>
      {(line || ctx.cancelling) && (
        <div
          data-testid="pending-uploads"
          className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-control border border-line-strong bg-surface-sunken px-3.5 py-2.5 text-sm text-muted"
        >
          <p role="status">
            {ctx.cancelling ? (
              "Cancelling…"
            ) : (
              <>
                <span className="font-medium text-foreground">{line!.lead}</span> · {line!.rest}
              </>
            )}
          </p>
          <Button size="sm" onClick={ctx.cancelAll} disabled={ctx.cancelling}>
            Cancel all
          </Button>
        </div>
      )}
      {ctx.notice &&
        (ctx.notice.tone === "danger" ? (
          <Alert tone="danger">{ctx.notice.text}</Alert>
        ) : (
          <p role="status" className="rounded-control border border-line-strong bg-surface-sunken px-4 py-3 text-sm text-muted">
            {ctx.notice.text}
          </p>
        ))}
      {ctx.adding > 0 && !line && (
        <p role="status" className="text-sm text-muted">
          Adding {ctx.adding === 1 ? "the track" : `${ctx.adding} tracks`}…
        </p>
      )}
      {ctx.leftOut.length > 0 && (
        <div role="status" className="flex flex-col gap-1 rounded-control border border-line-strong bg-surface-sunken px-4 py-3 text-sm text-muted">
          {ctx.leftOut.map((l, i) => (
            <p key={i}>
              Left out <span className="font-mono text-foreground">{l.name}</span>
              {l.reason}
            </p>
          ))}
        </div>
      )}
      {ctx.error && <Alert tone="danger">{ctx.error}</Alert>}
    </div>
  );
}
