"use client";

import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { DropFeedback, useFileDrop, type FileDrag } from "@/components/file-drop";
import { checkPickedFile, isBusy } from "@/components/version-upload";
import { ACCEPT_ATTR, FORMATS_TEXT, MAX_UPLOAD_BYTES } from "@/lib/upload-rules";
import { Alert, BusyBar, Button, cx } from "@/components/ui";
import { UploadIcon } from "@/components/upload-icon";
import {
  cancelledNotice,
  dropBadge,
  newTracksLabel,
  pendingLine,
  playerTarget,
  refusedMessage,
  rowDropState,
  targetTrackId,
  type PendingNew,
  type RowDrop,
} from "@/lib/drop-rules";
import { useProjectUploads } from "../track-uploads";
import { checkFiles, LeftOutNote, rowTitle } from "@/components/track-file-list";
import { compareFileNames } from "@/lib/track-file-rules";
import { matchTracks } from "@/lib/match-rules";
import type { RenderAsk } from "@/lib/delivery-rules";
import { RenderAskDialog, type RenderAskHandle } from "./render-ask";
import { RoundDialog, type Round, type RoundPlan } from "./round-dialog";
import { VersionDialog } from "./version-dialog";
import { useAddTracks } from "./add-tracks";

/**
 * A track as its next version needs it: its title, its latest version's file name (a dropped file is matched to both,
 * #336) and the version the next upload becomes. `renderAsk` and `delivered`: an
 * approved track's Upload and drop ask first what the file is (#585).
 */
export type DropTrack = { id: string; title: string; latestFile: string | null; nextVersion: number; renderAsk?: RenderAsk | null; delivered?: boolean };

type Ctx = {
  drag: FileDrag | null;
  /** What a drop on this target (a track's row or player) would do, while files are dragged over it. */
  over: (target: string) => RowDrop | null;
  /** Opens the dialog for the track's next version (#769). */
  openUpload: (trackId: string) => void;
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

/**
 * Files dropped on a project page (#329, mockup A). Dropped on a track row or on the player (#769), one file becomes that
 * track's next version (the same upload as its Upload vN button, whose dialog this holds too); several are refused with a
 * message. Dropped anywhere else (header, comments), each file becomes a new track at the end, titled from its title tag, else its file name (title tag only:
 * the project has its artist, and new tracks go at the end whatever their track number tags say, #253), made at once
 * and uploaded up to 3 at a time (#338) with progress in its row (`TrackUploads.addChecked`). If any file matches
 * a track, `RoundDialog` asks first whether they're new versions (#336). Files dropped on this project's
 * row on the Projects page join the same queue there (#365), and their note shows here. While files are dragged, the page's edge (amber for new tracks, grey over a
 * row), the row, and a badge by the pointer say what a drop does. Studio members only: the page authorizes itself, and
 * the actions it calls check membership again.
 */
export function ProjectDrop({
  projectId,
  title,
  tracks,
  children,
}: {
  projectId: string;
  /** The project's title, for the header's upload panel on other pages (#365). */
  title: string;
  tracks: DropTrack[];
  children: ReactNode;
}) {
  const uploads = useProjectUploads();
  // A drop on a row refused, or a file that failed its check: the queue's note holds what a drop of new tracks did.
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [notice, setNotice] = useState<Ctx["notice"]>(null);
  const askRef = useRef<RenderAskHandle>(null);
  // The track whose Upload vN dialog is open (#769), and a count that starts each opening afresh. Held here, outside the
  // player and the sheet: they remount when another upload finishes, and the dialog must not close with them.
  const [opened, setOpened] = useState<{ n: number; trackId: string | null }>({ n: 0, trackId: null });
  // The dropped files that match tracks, while the dialog asks about them (#336), and a count that starts each afresh.
  const [asked, setAsked] = useState<{ n: number; round: Round | null }>({ n: 0, round: null });
  const closeRound = () => setAsked((a) => ({ ...a, round: null }));
  const byId = new Map(tracks.map((t) => [t.id, t]));
  const trackOf = (target: string | null) => byId.get(targetTrackId(target) ?? "") ?? null;
  const uploadTo = byId.get(opened.trackId ?? "") ?? null;
  const busyRow = (trackId: string) => {
    const u = uploads?.get(trackId);
    return !!u && (isBusy(u.phase) || u.queued === true);
  };
  const nextFor = (t: DropTrack) => Math.max(t.nextVersion, uploads?.get(t.id).floor ?? 0);

  const note = uploads?.note(projectId);
  useEffect(() => {
    uploads?.nameProject(projectId, title);
    uploads?.freshen(projectId); // an upload that finished on the way here (#351)
  });

  async function addNew(files: File[]) {
    if (!uploads) return;
    setError(null);
    const checked = await checkFiles(files);
    const rows = checked.rows.toSorted((a, b) => compareFileNames(a.name, b.name));
    const matches = matchTracks(rows.map((r) => ({ title: rowTitle(r), name: r.name })), tracks);
    if (matches.every((m) => m.kind === "none")) return uploads.addChecked(projectId, checked);
    setAsked((a) => ({ n: a.n + 1, round: { rows, matches, leftOut: checked.leftOut } }));
  }

  function uploadRound({ versions, newTracks }: RoundPlan) {
    closeRound();
    for (const { track, file, deliversFor } of versions) void uploads?.send(projectId, track.id, file, track.next, track.title, { deliversFor, stay: true });
    if (newTracks.length > 0) void uploads?.addTracks(projectId, newTracks);
  }

  async function cancelAll() {
    if (!uploads || cancelling) return;
    setCancelling(true);
    setNotice(null);
    const r = await uploads.cancelAll(projectId);
    setCancelling(false);
    if (r.cancelled > 0) setNotice(cancelledNotice(r.cancelled, r.notRemoved));
  }

  async function onDrop(files: File[], target: string | null) {
    if (!uploads) return;
    const t = trackOf(target);
    if (!t) return addNew(files);
    uploads.clearNote(projectId);
    if (busyRow(t.id)) return setError(`${t.title} is still uploading. Drop the file again when it's done.`);
    if (files.length > 1) return setError(refusedMessage(t.title, files.length));
    const f = files[0];
    const err = await checkPickedFile(f);
    if (err) return setError(`${f.name}: ${err}`);
    setError(null);
    const next = nextFor(t);
    if (t.renderAsk && askRef.current) {
      const answer = await askRef.current.ask({ file: f, next, title: t.title, approved: t.renderAsk, delivered: t.delivered ?? false });
      if (answer === null || uploads.pendingNow(t.id)) return; // Cancel, or an upload to it started meanwhile
      uploads.send(projectId, t.id, f, next, t.title, answer === "review" ? {} : answer);
      return;
    }
    uploads.send(projectId, t.id, f, next, t.title);
  }

  const drag = useFileDrop({ enabled: uploads !== null, onDrop: (files, target) => void onDrop(files, target) });
  // A message stays until the next drag (set while rendering, as React suggests for state that follows other state).
  const dragging = drag !== null;
  const [wasDragging, setWasDragging] = useState(false);
  if (dragging !== wasDragging) {
    setWasDragging(dragging);
    if (dragging) {
      setError(null);
      uploads?.clearNote(projectId);
      setNotice(null);
    }
  }

  const over = trackOf(drag?.target ?? null);
  const overState = drag && over ? rowDropState({ count: drag.count, busy: busyRow(over.id), nextVersion: nextFor(over) }) : null;

  return (
    <DropContext.Provider
      value={{
        drag,
        over: (target) => (drag?.target === target ? overState : null),
        openUpload: (trackId) => setOpened((o) => ({ n: o.n + 1, trackId })),
        adding: note?.adding ?? 0,
        leftOut: note?.leftOut ?? [],
        error: error ?? note?.error ?? null,
        pending: uploads?.pending(projectId) ?? { uploading: 0, waiting: 0, failed: 0 },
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
      <RenderAskDialog ref={askRef} />
      <RoundDialog
        opening={asked.n}
        round={asked.round}
        tracks={tracks.map((t) => ({ ...t, next: nextFor(t), busy: busyRow(t.id) }))}
        onClose={closeRound}
        onNewTracks={() => {
          closeRound();
          if (asked.round) void uploads?.addChecked(projectId, asked.round);
        }}
        onUpload={uploadRound}
      />
      <VersionDialog
        opening={opened.n}
        track={uploadTo}
        next={uploadTo ? nextFor(uploadTo) : 1}
        busy={uploadTo !== null && busyRow(uploadTo.id)}
        onClose={() => setOpened((o) => ({ ...o, trackId: null }))}
        onUpload={(file, deliversFor) => {
          if (uploadTo) void uploads?.send(projectId, uploadTo.id, file, nextFor(uploadTo), uploadTo.title, { deliversFor });
        }}
      />
    </DropContext.Provider>
  );
}

/** What a drop on this target (`rowTarget`, `playerTarget`) would do while files are dragged over it, or null. */
export function useTargetDrop(target: string): RowDrop | null {
  return useContext(DropContext)?.over(target) ?? null;
}

/** `openUpload(trackId)`: the dialog for a track's next version (#769). Only inside `ProjectDrop` (the project page). */
export function useOpenUpload(): (trackId: string) => void {
  const ctx = useContext(DropContext);
  if (!ctx) throw new Error("useOpenUpload needs <ProjectDrop> (the project page)");
  return ctx.openUpload;
}

/** The player's dashed edge while files are dragged over it (#769): amber, or red when it refuses them. */
export function PlayerDropEdge({ trackId }: { trackId: string }) {
  const drop = useTargetDrop(playerTarget(trackId));
  if (!drop) return null;
  return (
    <div
      aria-hidden
      data-testid="player-drop-edge"
      className={cx(
        "pointer-events-none absolute inset-0 z-10 rounded-card border-2 border-dashed",
        drop.kind === "over" ? "border-primary" : "border-danger",
      )}
    />
  );
}

/**
 * Where new tracks land, at the end of the track sheet (or under a single's player), while files are dragged: amber
 * while a drop adds them ("Drop to add 3 new tracks at the end"), quiet while the pointer is over a row or the player.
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
          <Button size="sm" onClick={ctx.cancelAll} busy={ctx.cancelling}>
            Cancel all
          </Button>
          {ctx.adding > 0 && <BusyBar label="Making the tracks" />}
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
        <div className="flex flex-col gap-2">
          <BusyBar label="Making the tracks" />
          <p role="status" className="text-sm text-muted">
            Adding {ctx.adding === 1 ? "the track" : `${ctx.adding} tracks`}…
          </p>
        </div>
      )}
      <LeftOutNote leftOut={ctx.leftOut} />
      {ctx.error && <Alert tone="danger">{ctx.error}</Alert>}
    </div>
  );
}

/**
 * A project with no tracks (#534, review finding S10; RG's check 2026-12-16): the empty state is the drop zone, with one
 * action and one sentence saying what happens to the files. Dropped files go straight in (`ProjectDrop`); chosen ones
 * open Add tracks with them, where their titles can change first.
 */
export function EmptyProject() {
  const ctx = useContext(DropContext);
  const addTracks = useAddTracks();
  const input = useRef<HTMLInputElement>(null);
  const headingId = useId();
  const drag = ctx?.drag ?? null;
  return (
    <section
      aria-labelledby={headingId}
      className={cx(
        "flex flex-col items-start gap-3 rounded-card p-6",
        drag ? "border-2 border-dashed border-primary bg-accent-surface" : "border border-dashed border-line-strong",
      )}
    >
      <div className="flex flex-col gap-1">
        <h2 id={headingId} className="font-medium">
          No tracks yet
        </h2>
        <p className="text-sm text-subtle">
          <span className="pointer-coarse:hidden">Drop mixes here, or choose files. </span>Each file becomes a track and starts uploading.
        </p>
      </div>
      <input
        ref={input}
        type="file"
        multiple
        accept={ACCEPT_ATTR}
        tabIndex={-1}
        aria-label="Mix files"
        data-testid="empty-project-input"
        className="sr-only"
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files ?? []);
          e.currentTarget.value = "";
          if (files.length > 0) addTracks(files);
        }}
      />
      <Button variant="primary" onClick={() => input.current?.click()}>
        Choose files
      </Button>
      <p className="text-xs text-subtle">
        {FORMATS_TEXT}, up to {MAX_UPLOAD_BYTES / 1024 / 1024} MB each
      </p>
    </section>
  );
}
