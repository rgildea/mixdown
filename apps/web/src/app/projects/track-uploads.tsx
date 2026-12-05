"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useParams, useRouter } from "next/navigation";
import {
  callAction,
  createVersionUploader,
  isBusy,
  makePreview,
  useUnloadWarning,
  type PreviewPhase,
  type PreviewSource,
  type SavedUpload,
  type VersionUploader,
  type UploadPhase,
} from "@/components/version-upload";
import { trackHref } from "@/lib/project-rules";
import type { PendingNew } from "@/lib/drop-rules";
import { compareFileNames, startUploads } from "@/lib/track-file-rules";
import { checkFiles, rowTitle, type LeftOut } from "@/components/track-file-list";
import type { RunFile } from "@/lib/upload-progress-rules";
import { createTrack } from "./actions";
import { deleteTracks } from "@/app/project-actions";
import { MAX_TRACKS_PER_DELETE } from "@/lib/track-delete-rules";

/** One track's upload, as its row (or a single's player) shows it. */
export type TrackUpload = {
  phase: UploadPhase;
  /** The file being sent, kept for "Try again". */
  file: File | null;
  /** The number the next try gets after losing a race for one (#113): the label shows at least this. */
  floor: number;
  /** Waiting its turn in the queue, up to 3 upload at a time across projects (#338, #365): a new track or a new version. */
  queued?: boolean;
  /** The file it came from, shown in its row until it's uploaded (#329 mockup 329-progress). */
  fileName?: string;
  /** Cancelled, and its new track being deleted (#344). */
  removing?: boolean;
  /** The project it belongs to (#365: one queue serves every project), and the track's title for the header's panel. */
  projectId?: string;
  title?: string;
  /** The version it becomes, when known (an upload of a track's next version). */
  version?: number | null;
};

const IDLE: TrackUpload = { phase: { name: "idle" }, file: null, floor: 0, queued: false, fileName: undefined, removing: false };

/** A version's preview copy being made after its upload (#455, mockup B), or why it couldn't be. */
export type PreviewJob = { versionId: string; versionNumber: number; projectId: string; phase: PreviewPhase };

/** What a project's last drop did that its rows don't show (#329): tracks being made, files left out, an error. */
export type DropNote = { adding: number; leftOut: LeftOut[]; error: string | null };
const NO_NOTE: DropNote = { adding: 0, leftOut: [], error: null };

/** A project's current run of uploads (#365): the files it finished, and whether the panel's "uploaded" line was seen. */
type Run = { done: RunFile[]; seen: boolean };

/** A new track to make from a file (#329): its title and the file to upload as its first version. */
export type NewTrack = { title: string; file: File };
/** What `addTracks` made: the new tracks' ids, in order, and why it stopped early (and whether trying again can help). */
export type MadeTracks = { trackIds: string[]; error: string | null; retryable: boolean };

type Uploads = {
  get: (trackId: string) => TrackUpload;
  /**
   * Sends `file` as the track's next version; `next` is the number its button showed, `title` the track's. Resolves true
   * once it's saved, false if it failed (its phase says why) or was cancelled.
   */
  send: (projectId: string, trackId: string, file: File, next: number, title: string) => Promise<boolean>;
  reset: (trackId: string) => void;
  /**
   * Makes a track at the end of the project for each file, in order, then uploads them up to 3 at a time (#329, #338).
   * Every way to add tracks from files ends here (#351): a drop, New project, Add track's several files. Resolves once
   * the tracks are made (or one couldn't be: the ones before it still upload), with their ids and the error if any.
   * `keep` (New project): the tracks stay if their uploads are cancelled, as before #351 (Cancel only stops the upload,
   * as for a new version); otherwise they're new tracks that Cancel and Cancel all remove (#344).
   */
  addTracks: (projectId: string, tracks: NewTrack[], opts?: { keep?: boolean }) => Promise<MadeTracks>;
  /**
   * Checks dropped files, titles each from its title tag or else its file name, and adds them as new tracks in file-name
   * order (#329). What it left out, and any error, go in the project's note.
   */
  addFiles: (projectId: string, files: File[]) => Promise<void>;
  /** The project's drop note, and clearing it (the next drag does). */
  note: (projectId: string) => DropNote;
  clearNote: (projectId: string) => void;
  /**
   * Cancels a track's upload (#344): a waiting one leaves the queue, a running one stops. A new track made from a dropped
   * file (no mix yet) is deleted too. Resolves false if that delete failed (the row says so and keeps Remove track).
   */
  cancel: (trackId: string) => Promise<boolean>;
  /** Stops a track's upload without deleting anything: Delete track… does that itself. */
  stop: (trackId: string) => void;
  /** Cancels the project's new tracks not uploaded yet, and any of a drop still being made (#344's Cancel all). */
  cancelAll: (projectId: string) => Promise<{ cancelled: number; notRemoved: number }>;
  /** The project's new tracks from dropped files that aren't uploaded yet: uploading, waiting, failed. */
  pending: (projectId: string) => PendingNew;
  /**
   * The project's current run, one entry per file (#365): pending and failed uploads, and the ones finished since it
   * last had none pending. Failures the engineer has seen (by opening the project) are left out when `unseenOnly`.
   */
  run: (projectId: string, opts?: { unseenOnly?: boolean }) => RunFile[];
  /** Projects with something to show in the header's panel: uploading, an unseen failure, or a finished run not yet seen. */
  projects: () => { id: string; title: string; files: RunFile[] }[];
  /** How many files upload now, across all projects (#338's cap of 3, for every upload since #365). */
  running: number;
  /** Marks finished runs as seen (the panel closed), so their "uploaded" line goes. */
  seeRuns: () => void;
  /** Names a project for the panel; its pages and the Projects rows call it. */
  nameProject: (projectId: string, title: string) => void;
  /** Re-renders the project's page if an upload finished while it wasn't showing; its page calls it as it opens. */
  freshen: (projectId: string) => void;
  /** The track's preview copy in progress or failed (#455), if any. */
  preview: (trackId: string) => PreviewJob | null;
  /** Make it now (#455): makes a saved version's missing preview copy, from its stored audio. */
  makePreview: (projectId: string, trackId: string, versionId: string, versionNumber: number, source: PreviewSource) => void;
};

/** The page and its selected track. */
const here = () => `${window.location.pathname}?track=${new URLSearchParams(window.location.search).get("track") ?? ""}`;

const UploadsContext = createContext<Uploads | null>(null);

/**
 * Every project's per-track uploads (#246), held in the `/projects` layout (#365, ADR 0022) so they outlive the page's
 * rows and the page itself. The track sheet sits inside the player, which remounts on every track switch and every new
 * version, so an upload's progress, error and "Try again" kept in a row would vanish mid-upload. They carry on through
 * Add track, other projects and the Projects page, each upload remembering its project; leaving `/projects` (Profile,
 * sign out) cancels them, after a confirm (#355).
 */
export function TrackUploads({ children }: { children: ReactNode }) {
  const router = useRouter();
  // The project on screen, if any: its own uploads show in its rows, not in the header (#365).
  const { id: onScreen } = useParams<{ id?: string }>();
  const [uploads, setUploads] = useState<Record<string, TrackUpload>>({});
  const [runs, setRuns] = useState<Record<string, Run>>({});
  const [notes, setNotes] = useState<Record<string, DropNote>>({});
  const [names, setNames] = useState<Record<string, string>>({});
  // Failed uploads whose project was opened since they failed: the header no longer counts them (365-a-failed).
  const [seenFailures, setSeenFailures] = useState<ReadonlySet<string>>(new Set());
  // The latest uploads, for code that runs after an await.
  const latest = useRef(uploads);
  useEffect(() => {
    latest.current = uploads;
  });
  const latestPreviews = useRef<Record<string, PreviewJob>>({});
  const onScreenRef = useRef(onScreen);
  useEffect(() => {
    onScreenRef.current = onScreen;
  });
  // Each uploader with the switch that silences it when its upload is cancelled (#344).
  const uploaders = useRef(new Map<string, { u: VersionUploader; stop: () => void }>());
  // Resolves a running upload's wait at once when it's cancelled: an aborted AIFF copy never settles (mix-upload.tsx).
  const stops = useRef(new Map<string, () => void>());
  // New tracks made from dropped files and not uploaded yet, with their project and the Cancel all generation they were
  // made in (#344). Kept here, not read from rendered state, which lags behind a track made a moment ago.
  const fresh = useRef(new Map<string, { projectId: string; gen: number }>());
  // Per project (#365): Cancel all on one project never stops another's drop.
  const generation = useRef(new Map<string, number>());
  const genOf = (projectId: string) => generation.current.get(projectId) ?? 0;
  // One drop's tracks are made before the next drop's of the same project, so each drop's tracks stay together and in
  // order; another project's drop doesn't wait for them.
  const making = useRef(new Map<string, Promise<unknown>>());
  // Files uploading or waiting, by project: whether a new upload joins its project's run or starts one (#365).
  const pendingIds = useRef(new Map<string, string>());
  const attempted = useRef(new Map<string, number>());
  // Projects whose uploads finished while another page showed (`refreshFor`).
  const stale = useRef(new Set<string>());
  const mounted = useRef(true);
  // Files waiting for their turn, and how many of them are uploading now (#338): new tracks from files (#329) and, since
  // #365, new versions too, so the cap of 3 holds for every upload. A new version carries the number its button showed
  // and where the engineer was when it was picked.
  // `done` hears how a new version's upload ended (Add track's one file waits for it, #351).
  type Queued = { projectId: string; trackId: string; file: File; version?: { next: number; from: string }; done?: (ok: boolean) => void };
  const queue = useRef<Queued[]>([]);
  const running = useRef(0);
  // Preview copies (#455, mockup B): made one at a time after their uploads are saved (each holds a decoded mix, up to
  // hundreds of MB), oldest first. `previewing` is the one being made, to cancel when the track goes or the layout does.
  const [previews, setPreviews] = useState<Record<string, PreviewJob>>({});
  const previewQueue = useRef<{ trackId: string; versionId: string; source: PreviewSource }[]>([]);
  const previewing = useRef<{ trackId: string; cancel: () => void } | null>(null);
  useEffect(() => {
    latestPreviews.current = previews;
  });
  // Every project, the Projects page and Add track keep the uploads (this layout); a link out of /projects asks first (#355).
  // A preview copy being made doesn't ask: its version is saved and plays, the row says "Keep this tab open", and a copy
  // that never got made is offered again as Make it now.
  useUnloadWarning(Object.values(uploads).some((u) => isBusy(u.phase) || u.queued), { keepWithin: "/projects" });

  // Opening a project sees its failures (they stay in its rows) and its finished run (set while rendering, as React
  // suggests for state that follows other state).
  if (onScreen) {
    const failed = Object.entries(uploads).filter(([id, u]) => u.projectId === onScreen && u.phase.name === "error" && !seenFailures.has(id));
    if (failed.length > 0) setSeenFailures((s) => new Set([...s, ...failed.map(([id]) => id)]));
    if (runs[onScreen] && !runs[onScreen].seen) setRuns((r) => ({ ...r, [onScreen]: { ...r[onScreen], seen: true } }));
  }

  useEffect(() => {
    mounted.current = true;
    const all = uploaders.current;
    const making = previewing;
    return () => {
      mounted.current = false;
      for (const e of all.values()) e.u.abort();
      making.current?.cancel();
    };
  }, []);

  const patch = (trackId: string, p: Partial<TrackUpload> | ((u: TrackUpload) => Partial<TrackUpload>)) =>
    setUploads((all) => {
      const u = all[trackId] ?? IDLE;
      return { ...all, [trackId]: { ...u, ...(typeof p === "function" ? p(u) : p) } };
    });

  const isPending = (u: TrackUpload) => isBusy(u.phase) || u.queued === true;

  /** A file of `projectId` starts or joins the queue: a project with nothing pending starts a new run (#365). */
  function joinRun(projectId: string, trackId: string) {
    const going = [...pendingIds.current].some(([id, p]) => id !== trackId && p === projectId);
    pendingIds.current.set(trackId, projectId);
    if (!going) setRuns((r) => ({ ...r, [projectId]: { done: [], seen: false } }));
    setSeenFailures((s) => {
      if (!s.has(trackId)) return s;
      const rest = new Set(s);
      rest.delete(trackId);
      return rest;
    });
  }

  /** A file of the run finished: it counts as done until the next run starts. */
  function finishRun(projectId: string, u: TrackUpload) {
    const size = u.file?.size ?? 0;
    const done: RunFile = { state: "done", size, loaded: size, title: u.title ?? u.fileName ?? "", version: u.version ?? null };
    setRuns((r) => ({ ...r, [projectId]: { done: [...(r[projectId]?.done ?? []), done], seen: projectId === onScreenRef.current } }));
  }

  /**
   * Re-renders the page if it shows the project (or the Projects list): another project's page has nothing new. Else
   * the project is marked stale, and its page refreshes when it opens (`freshen`): a link to it may have fetched the page
   * before the upload finished (New project opens the project as its uploads start, #351).
   */
  function refreshFor(projectId: string) {
    const path = window.location.pathname;
    if (path === "/projects" || path === `/projects/${projectId}` || path.startsWith(`/projects/${projectId}/`)) router.refresh();
    else stale.current.add(projectId);
  }

  function uploaderFor(trackId: string) {
    let e = uploaders.current.get(trackId);
    if (!e) {
      let live = true;
      const u = createVersionUploader({
        setPhase: (phase) => live && patch(trackId, { phase }),
        alive: () => live && mounted.current,
        onRestart: () => patch(trackId, { floor: (attempted.current.get(trackId) ?? 0) + 1 }),
        onSaved: (saved) => queuePreview(latest.current[trackId]?.projectId ?? onScreenRef.current ?? "", trackId, saved),
      });
      e = {
        u,
        stop: () => {
          live = false;
          u.abort();
        },
      };
      uploaders.current.set(trackId, e);
    }
    return e.u;
  }

  /**
   * Uploads `file` to the track; false at once if the upload is cancelled meanwhile. Once a mix is saved the track is no
   * longer a new one, whichever way it got there (the queue, Try again, Upload mix), so Cancel all never deletes it.
   */
  async function upload(trackId: string, file: File) {
    const stopped = new Promise<false>((resolve) => stops.current.set(trackId, () => resolve(false)));
    const ok = await Promise.race([uploaderFor(trackId).upload(trackId, file), stopped]).finally(() => {
      stops.current.delete(trackId);
      pendingIds.current.delete(trackId);
    });
    if (ok) fresh.current.delete(trackId);
    return ok;
  }

  /** Queues a saved version's preview copy (#455): it waits for the one being made, then runs. */
  function queuePreview(projectId: string, trackId: string, { versionId, versionNumber, source }: SavedUpload) {
    // A newer upload of the track replaces a copy still waiting for an older version: the row shows the newest.
    previewQueue.current = previewQueue.current.filter((q) => q.trackId !== trackId);
    if (previewing.current?.trackId === trackId) {
      previewing.current.cancel();
      previewing.current = null;
    }
    previewQueue.current.push({ trackId, versionId, source });
    setPreviews((all) => ({ ...all, [trackId]: { versionId, versionNumber, projectId, phase: { name: "waiting" } } }));
    runPreviews();
  }

  function runPreviews() {
    if (!mounted.current || previewing.current) return;
    const next = previewQueue.current.shift();
    if (!next) return;
    const { trackId, versionId, source } = next;
    const setPhase = (phase: PreviewPhase) =>
      setPreviews((all) => (all[trackId]?.versionId === versionId ? { ...all, [trackId]: { ...all[trackId], phase } } : all));
    const job = makePreview(versionId, source, setPhase);
    const entry = { trackId, cancel: job.cancel };
    previewing.current = entry;
    void job.done.then((ok) => {
      if (previewing.current !== entry) return; // cancelled: whoever cancelled it moves on
      previewing.current = null;
      if (ok && mounted.current) {
        const projectId = latestPreviews.current[trackId]?.projectId;
        setPreviews((all) => {
          if (all[trackId]?.versionId !== versionId) return all;
          const rest = { ...all };
          delete rest[trackId];
          return rest;
        });
        if (projectId) refreshFor(projectId); // the row stops offering Make it now
      }
      runPreviews();
    });
  }

  /** Stops the track's preview copy, waiting or being made (its track is being deleted, or its upload restarted). */
  function stopPreview(trackId: string) {
    previewQueue.current = previewQueue.current.filter((q) => q.trackId !== trackId);
    if (previewing.current?.trackId === trackId) {
      previewing.current.cancel();
      previewing.current = null;
      runPreviews();
    }
    setPreviews((all) => {
      if (!all[trackId]) return all;
      const rest = { ...all };
      delete rest[trackId];
      return rest;
    });
  }

  /** Takes the track out of the queue and stops its upload; a later upload to it starts afresh. */
  function halt(trackId: string) {
    stopPreview(trackId);
    for (const q of queue.current) if (q.trackId === trackId) q.done?.(false);
    queue.current = queue.current.filter((q) => q.trackId !== trackId);
    pendingIds.current.delete(trackId);
    uploaders.current.get(trackId)?.stop();
    uploaders.current.delete(trackId);
    stops.current.get(trackId)?.();
  }

  function stop(trackId: string) {
    halt(trackId);
    fresh.current.delete(trackId);
    patch(trackId, IDLE);
  }

  /**
   * Deletes new tracks whose uploads were cancelled, in one Server Action that refreshes the page once (#351; one per
   * track made N requests, each re-rendering the page). Returns the ones that went; the rest keep their row with an error.
   */
  async function removeNew(trackIds: string[]) {
    for (const id of trackIds) {
      halt(id);
      patch(id, { removing: true, queued: false, phase: { name: "idle" } });
    }
    const chunks = Array.from({ length: Math.ceil(trackIds.length / MAX_TRACKS_PER_DELETE) }, (_, i) =>
      trackIds.slice(i * MAX_TRACKS_PER_DELETE, (i + 1) * MAX_TRACKS_PER_DELETE),
    );
    const results = await Promise.all(chunks.map((ids) => deleteTracks({ trackIds: ids }).catch(() => null)));
    const gone = new Set(results.flatMap((r) => (r?.ok ? r.removed : [])));
    if (!mounted.current) return gone;
    for (const id of gone) fresh.current.delete(id);
    setUploads((all) => {
      const rest = { ...all };
      for (const id of trackIds) {
        if (gone.has(id)) delete rest[id];
        else
          rest[id] = { ...(rest[id] ?? IDLE), removing: false, phase: { name: "error", message: "Couldn't remove the track. Try again.", retryable: false } };
      }
      return rest;
    });
    return gone;
  }

  async function remove(trackId: string) {
    if (!fresh.current.has(trackId)) {
      stop(trackId);
      return true;
    }
    return (await removeNew([trackId])).has(trackId);
  }

  async function cancelAll(projectId: string) {
    const before = genOf(projectId) + 1;
    generation.current.set(projectId, before);
    // Only this project's (#365). Stop everything going up now, then let a drop still being made stop after its current
    // track.
    const mine = (id: string) => fresh.current.get(id)?.projectId === projectId;
    for (const id of fresh.current.keys()) if (mine(id)) halt(id);
    await making.current.get(projectId);
    const ids = [...fresh.current].filter(([id, f]) => f.gen < before && mine(id)).map(([id]) => id);
    const gone = ids.length > 0 ? await removeNew(ids) : new Set<string>();
    return { cancelled: ids.length, notRemoved: ids.length - gone.size };
  }

  function send(projectId: string, trackId: string, file: File, next: number, title: string): Promise<boolean> {
    joinRun(projectId, trackId);
    // A new track from dropped files (Try again, or Upload mix on its row) takes its turn in the queue, so the cap of 3
    // holds for everything the drop uploads (#338).
    if (fresh.current.has(trackId)) {
      patch(trackId, { file, queued: true, phase: { name: "idle" }, projectId, title });
      return new Promise((done) => {
        queue.current.push({ projectId, trackId, file, done });
        runQueue();
      });
    }
    attempted.current.set(trackId, next);
    patch(trackId, { file, projectId, title, version: next, queued: true, phase: { name: "idle" } });
    // Where the engineer was when it was picked (page and selected track; not ?v or ?t): if they've since moved on, to
    // another track or to Add track (also in this layout), a finished upload doesn't pull them back.
    return new Promise((done) => {
      queue.current.push({ projectId, trackId, file, version: { next, from: here() }, done });
      runQueue();
    });
  }

  const patchNote = (projectId: string, p: (n: DropNote) => Partial<DropNote>) =>
    setNotes((all) => {
      const n = all[projectId] ?? NO_NOTE;
      return { ...all, [projectId]: { ...n, ...p(n) } };
    });

  /** Makes the tracks (counted in the project's note while they're made) and queues their uploads. */
  async function addTracks(projectId: string, tracks: NewTrack[], { keep = false } = {}) {
    const gen = genOf(projectId);
    const k = tracks.length;
    // Counted per drop: drops overlap, and the note says "Adding…" until the last one's tracks are made.
    patchNote(projectId, (n) => ({ adding: n.adding + k }));
    const run = (making.current.get(projectId) ?? Promise.resolve()).then(() => makeTracks(projectId, tracks, gen, keep));
    making.current.set(projectId, run);
    const r = await run;
    patchNote(projectId, (n) => ({
      adding: n.adding - k,
      ...(r.error ? { error: r.trackIds.length > 0 ? `Added ${r.trackIds.length} of ${k} tracks. ${r.error}` : r.error } : {}),
    }));
    return r;
  }

  async function addFiles(projectId: string, files: File[]) {
    patchNote(projectId, () => ({ error: null, leftOut: [] }));
    const { rows, leftOut } = await checkFiles(files);
    patchNote(projectId, () => ({ leftOut }));
    const tracks: NewTrack[] = rows
      .sort((a, b) => compareFileNames(a.name, b.name))
      .map((r) => ({ file: r.file, title: rowTitle(r) }));
    if (tracks.length > 0) await addTracks(projectId, tracks);
  }

  async function makeTracks(projectId: string, tracks: NewTrack[], gen: number, keep: boolean): Promise<MadeTracks> {
    const trackIds: string[] = [];
    let error: string | null = null;
    let retryable = false;
    for (const t of tracks) {
      if (!mounted.current) break; // left /projects: make no more tracks that nothing would upload
      if (genOf(projectId) !== gen) break; // Cancel all (#344)
      const r = await callAction(() => createTrack({ projectId, title: t.title }));
      if (!r.ok) {
        ({ error, retryable } = r);
        break;
      }
      trackIds.push(r.trackId);
      joinRun(projectId, r.trackId);
      if (keep) {
        // Kept tracks upload as a first version: no file name in the row, and Cancel only stops the upload.
        patch(r.trackId, { queued: true, file: t.file, projectId, title: t.title, version: 1, phase: { name: "idle" } });
        queue.current.push({ projectId, trackId: r.trackId, file: t.file, version: { next: 1, from: "" } });
        continue;
      }
      fresh.current.set(r.trackId, { projectId, gen });
      patch(r.trackId, { queued: true, file: t.file, fileName: t.file.name, projectId, title: t.title, version: 1 });
      if (genOf(projectId) !== gen) break; // made while Cancel all ran: it removes this one too
      queue.current.push({ projectId, trackId: r.trackId, file: t.file });
    }
    if (trackIds.length > 0) {
      router.refresh(); // the new rows, at the end
      runQueue();
    }
    return { trackIds, error, retryable };
  }

  // Up to 3 files at a time across all projects, started in order (#338, #365); each one that ends starts the next. A
  // failed one keeps its row's error and Try again; the rest carry on. A new track from a drop doesn't open its track
  // when it's done (the engineer stays where they are while the rest go up); a new version does, as its Upload always has.
  function runQueue() {
    if (!mounted.current) return;
    const { start, rest } = startUploads(queue.current, running.current);
    queue.current = rest;
    for (const { projectId, trackId, file, version, done } of start) {
      running.current++;
      attempted.current.set(trackId, version?.next ?? 1);
      patch(trackId, { queued: false });
      void upload(trackId, file)
        .then((ok) => {
          done?.(ok);
          if (!ok || !mounted.current) return;
          const u = latest.current[trackId];
          patch(trackId, IDLE);
          if (u) finishRun(projectId, version ? { ...u, version: Math.max(version.next, u.floor) } : u);
          // A new version opens its track on that version, if the engineer is still where they picked it: drop any
          // ?v=N (#87), then re-render with fresh data.
          if (version && here() === version.from && window.location.pathname === `/projects/${projectId}`)
            router.replace(trackHref(projectId, trackId));
          refreshFor(projectId);
        })
        .finally(() => {
          running.current--;
          runQueue();
        });
    }
  }

  function pending(projectId: string): PendingNew {
    const p: PendingNew = { uploading: 0, waiting: 0, failed: 0 };
    for (const u of Object.values(uploads)) {
      if (!u.fileName || u.removing || u.projectId !== projectId) continue;
      if (u.queued) p.waiting++;
      else if (isBusy(u.phase)) p.uploading++;
      else if (u.phase.name === "error") p.failed++;
    }
    return p;
  }

  function run(projectId: string, { unseenOnly = false } = {}): RunFile[] {
    const files: RunFile[] = [];
    for (const [id, u] of Object.entries(uploads)) {
      if (u.projectId !== projectId || u.removing) continue;
      const size = u.file?.size ?? 0;
      const title = u.title ?? u.fileName ?? "";
      const version = u.version ?? null;
      const p = u.phase;
      if (u.queued) files.push({ state: "waiting", size, loaded: 0, title, version });
      else if (isBusy(p)) {
        // An AIFF's total includes its playback copy once it's made: scale to the file's share.
        const loaded = p.name === "uploading" ? (p.loaded / p.total) * size : p.name === "finishing" ? size : 0;
        files.push({ state: "uploading", size, loaded, title, version });
      } else if (p.name === "error" && !(unseenOnly && seenFailures.has(id))) files.push({ state: "failed", size, loaded: 0, title, version });
    }
    return [...(runs[projectId]?.done ?? []), ...files];
  }

  function projects() {
    const ids = new Set([...Object.values(uploads).flatMap((u) => (u.projectId ? [u.projectId] : [])), ...Object.keys(runs)]);
    return [...ids].flatMap((id) => {
      const files = run(id, { unseenOnly: true });
      const showing = files.some((f) => f.state !== "done") || (files.length > 0 && !runs[id]?.seen);
      return showing ? [{ id, title: names[id] ?? "Project", files }] : [];
    });
  }

  const value: Uploads = {
    get: (trackId) => uploads[trackId] ?? IDLE,
    send,
    reset: (trackId) => patch(trackId, IDLE),
    addTracks,
    addFiles,
    note: (projectId) => notes[projectId] ?? NO_NOTE,
    clearNote: (projectId) => {
      if (notes[projectId] && (notes[projectId].error || notes[projectId].leftOut.length > 0))
        patchNote(projectId, () => ({ error: null, leftOut: [] }));
    },
    cancel: (trackId) => remove(trackId),
    stop,
    cancelAll,
    pending,
    run,
    projects,
    running: Object.values(uploads).filter((u) => !u.queued && isBusy(u.phase)).length,
    seeRuns: () =>
      setRuns((r) => {
        const done = Object.entries(r).filter(([id, x]) => !x.seen && !Object.values(latest.current).some((u) => u.projectId === id && isPending(u)));
        return done.length === 0 ? r : { ...r, ...Object.fromEntries(done.map(([id, x]) => [id, { ...x, seen: true }])) };
      }),
    nameProject: (projectId, title) => setNames((n) => (n[projectId] === title ? n : { ...n, [projectId]: title })),
    freshen: (projectId) => {
      if (stale.current.delete(projectId)) router.refresh();
    },
    preview: (trackId) => previews[trackId] ?? null,
    makePreview: (projectId, trackId, versionId, versionNumber, source) =>
      queuePreview(projectId, trackId, { versionId, versionNumber, source }),
  };
  return <UploadsContext.Provider value={value}>{children}</UploadsContext.Provider>;
}

/** Every project's uploads (#329's drops, #365): null outside the `/projects` layout. */
export function useProjectUploads() {
  return useContext(UploadsContext);
}

/** The upload queue, for New project and Add track (#351), which are always in the `/projects` layout. */
export function useUploadQueue() {
  const uploads = useContext(UploadsContext);
  if (!uploads) throw new Error("useUploadQueue needs <TrackUploads> (the /projects layout)");
  return uploads;
}

export function useTrackUpload(trackId: string) {
  const uploads = useUploadQueue();
  return {
    ...uploads.get(trackId),
    send: (projectId: string, file: File, next: number, title: string) => uploads.send(projectId, trackId, file, next, title),
    reset: () => uploads.reset(trackId),
    cancel: () => uploads.cancel(trackId),
    stop: () => uploads.stop(trackId),
  };
}


/** A track's preview copy (#455): the job in progress or failed, and Make it now. */
export function useTrackPreview(trackId: string) {
  const uploads = useUploadQueue();
  return { job: uploads.preview(trackId), make: uploads.makePreview };
}
