"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useParams, useRouter } from "next/navigation";
import { callAction, createMixUploader, isBusy, useUnloadWarning, type MixUploader, type UploadPhase } from "@/components/mix-upload";
import { trackHref } from "@/lib/project-rules";
import type { PendingNew } from "@/lib/drop-rules";
import { startUploads } from "@/lib/track-file-rules";
import { createTrack } from "../actions";

/** One track's upload, as its row (or a single's player) shows it. */
export type TrackUpload = {
  phase: UploadPhase;
  /** The file being sent, kept for "Try again". */
  file: File | null;
  /** The number the next try gets after losing a race for one (#113): the label shows at least this. */
  floor: number;
  /** Added from files dropped on the page (#329): waiting its turn in the queue, up to 3 upload at a time (#338). */
  queued?: boolean;
  /** The file it came from, shown in its row until it's uploaded (#329 mockup 329-progress). */
  fileName?: string;
  /** Cancelled, and its new track being deleted (#344). */
  removing?: boolean;
  /** SPIKE #339: the project it belongs to, now that one queue serves every project. */
  projectId?: string;
};

const IDLE: TrackUpload = { phase: { name: "idle" }, file: null, floor: 0, queued: false, fileName: undefined, removing: false };

/** A new track to make from a file (#329): its title and the file to upload as its first version. */
export type NewTrack = { title: string; file: File };

type Uploads = {
  get: (songId: string) => TrackUpload;
  /** Sends `file` as the track's next version; `next` is the number its button showed. */
  send: (projectId: string, songId: string, file: File, next: number) => void;
  reset: (songId: string) => void;
  /**
   * Makes a track at the end of the project for each file, in order, then uploads them up to 3 at a time (#329, #338). Resolves
   * once the tracks are made (or one couldn't be: the ones before it still upload), with the error if any.
   */
  addTracks: (projectId: string, tracks: NewTrack[]) => Promise<{ added: number; error: string | null }>;
  /**
   * Cancels a track's upload (#344): a waiting one leaves the queue, a running one stops. A new track made from a dropped
   * file (no mix yet) is deleted too. Resolves false if that delete failed (the row says so and keeps Remove track).
   */
  cancel: (songId: string) => Promise<boolean>;
  /** Stops a track's upload without deleting anything: Delete track… does that itself. */
  stop: (songId: string) => void;
  /** Cancels every new track not uploaded yet, and any of a drop still being made (#344's Cancel all). */
  cancelAll: () => Promise<{ cancelled: number; notRemoved: number }>;
  /** New tracks from dropped files that aren't uploaded yet: uploading, waiting, failed. */
  pending: PendingNew;
};

/** The page and its selected track. */
const here = () => `${window.location.pathname}?song=${new URLSearchParams(window.location.search).get("song") ?? ""}`;

const UploadsContext = createContext<Uploads | null>(null);

/**
 * The project page's per-track uploads (#246), held in its layout so they outlive the page's rows. The track sheet sits
 * inside the player, which remounts on every track switch and every new version, so an upload's progress, error and
 * "Try again" kept in a row would vanish mid-upload. They carry on through Add track (also in this layout); leaving the
 * project (e.g. for Projects) cancels them, after a confirm (#355).
 */
export function TrackUploads({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { id: here_ } = useParams<{ id?: string }>(); // SPIKE #339: the project on screen, if any
  const [uploads, setUploads] = useState<Record<string, TrackUpload>>({});
  const uploadsRef = useRef(uploads);
  useEffect(() => {
    uploadsRef.current = uploads;
  });
  // Each uploader with the switch that silences it when its upload is cancelled (#344).
  const uploaders = useRef(new Map<string, { u: MixUploader; stop: () => void }>());
  // Resolves a running upload's wait at once when it's cancelled: an aborted AIFF copy never settles (mix-upload.tsx).
  const stops = useRef(new Map<string, () => void>());
  // New tracks made from dropped files and not uploaded yet, with the Cancel all generation they were made in (#344).
  const fresh = useRef(new Map<string, number>());
  const generation = useRef(0);
  // One drop's tracks are made before the next drop's, so each drop's tracks stay together and in order.
  const making = useRef<Promise<unknown>>(Promise.resolve());
  const attempted = useRef(new Map<string, number>());
  const mounted = useRef(true);
  // Tracks added from files (#329), waiting for their turn, and how many of them are uploading now (#338).
  const queue = useRef<{ projectId: string; songId: string; file: File }[]>([]);
  const running = useRef(0);
  // Its tracks and Add track keep the uploads (this layout); a link anywhere else asks first (#355).
  useUnloadWarning(Object.values(uploads).some((u) => isBusy(u.phase) || u.queued), { keepWithin: "/projects" });

  useEffect(() => {
    mounted.current = true;
    const all = uploaders.current;
    return () => {
      mounted.current = false;
      for (const e of all.values()) e.u.abort();
    };
  }, []);

  const patch = (songId: string, p: Partial<TrackUpload> | ((u: TrackUpload) => Partial<TrackUpload>)) =>
    setUploads((all) => {
      const u = all[songId] ?? IDLE;
      return { ...all, [songId]: { ...u, ...(typeof p === "function" ? p(u) : p) } };
    });

  function uploaderFor(songId: string) {
    let e = uploaders.current.get(songId);
    if (!e) {
      let live = true;
      const u = createMixUploader({
        setPhase: (phase) => live && patch(songId, { phase }),
        alive: () => live && mounted.current,
        onRestart: () => patch(songId, { floor: (attempted.current.get(songId) ?? 0) + 1 }),
      });
      e = {
        u,
        stop: () => {
          live = false;
          u.abort();
        },
      };
      uploaders.current.set(songId, e);
    }
    return e.u;
  }

  /**
   * Uploads `file` to the track; false at once if the upload is cancelled meanwhile. Once a mix is saved the track is no
   * longer a new one, whichever way it got there (the queue, Try again, Upload mix), so Cancel all never deletes it.
   */
  async function upload(songId: string, file: File) {
    const stopped = new Promise<false>((resolve) => stops.current.set(songId, () => resolve(false)));
    const ok = await Promise.race([uploaderFor(songId).upload(songId, file), stopped]).finally(() => stops.current.delete(songId));
    if (ok) fresh.current.delete(songId);
    return ok;
  }

  /** Takes the track out of the queue and stops its upload; a later upload to it starts afresh. */
  function halt(songId: string) {
    queue.current = queue.current.filter((q) => q.songId !== songId);
    uploaders.current.get(songId)?.stop();
    uploaders.current.delete(songId);
    stops.current.get(songId)?.();
  }

  function stop(songId: string) {
    halt(songId);
    fresh.current.delete(songId);
    patch(songId, IDLE);
  }

  async function remove(songId: string, refresh: boolean) {
    if (!fresh.current.has(songId)) {
      stop(songId);
      return true;
    }
    halt(songId);
    patch(songId, { removing: true, queued: false, phase: { name: "idle" } });
    const ok = await deleteTrack(songId);
    if (!mounted.current) return ok;
    if (ok) {
      fresh.current.delete(songId);
      setUploads((all) => {
        const rest = { ...all };
        delete rest[songId];
        return rest;
      });
      if (refresh) router.refresh();
    } else {
      patch(songId, { removing: false, phase: { name: "error", message: "Couldn't remove the track. Try again.", retryable: false } });
    }
    return ok;
  }

  async function cancelAll() {
    const before = ++generation.current;
    // Stop everything going up now, then let a drop still being made stop after its current track.
    const mine = (id: string) => uploadsRef.current[id]?.projectId === here_; // SPIKE #339: this project's only
    for (const id of fresh.current.keys()) if (mine(id)) halt(id);
    await making.current;
    const ids = [...fresh.current].filter(([id, g]) => g < before && mine(id)).map(([id]) => id);
    const done = await Promise.all(ids.map((id) => remove(id, false)));
    if (mounted.current) router.refresh();
    return { cancelled: ids.length, notRemoved: done.filter((ok) => !ok).length };
  }

  async function send(projectId: string, songId: string, file: File, next: number) {
    // A new track from dropped files (Try again, or Upload mix on its row) takes its turn in the queue, so the cap of 3
    // holds for everything the drop uploads (#338).
    if (fresh.current.has(songId)) {
      patch(songId, { file, queued: true, phase: { name: "idle" } });
      queue.current.push({ projectId, songId, file });
      runQueue();
      return;
    }
    attempted.current.set(songId, next);
    patch(songId, { file, projectId });
    // Where the engineer was when it started (page and selected track; not ?v or ?t): if they've since moved on, to
    // another track or to Add track (also in this layout), a finished upload doesn't pull them back.
    const from = here();
    if (!(await upload(songId, file))) return;
    patch(songId, IDLE);
    // Open the track on its new current version: drop any ?v=N (#87), then re-render with fresh data.
    if (here() === from && window.location.pathname === `/projects/${projectId}`) router.replace(trackHref(projectId, songId));
    router.refresh();
  }

  function addTracks(projectId: string, tracks: NewTrack[]) {
    const gen = generation.current;
    const run = making.current.then(() => makeTracks(projectId, tracks, gen));
    making.current = run;
    return run;
  }

  async function makeTracks(projectId: string, tracks: NewTrack[], gen: number) {
    let added = 0;
    let error: string | null = null;
    for (const t of tracks) {
      if (!mounted.current) break; // left the project: make no more tracks that nothing would upload
      if (generation.current !== gen) break; // Cancel all (#344)
      const r = await callAction(() => createTrack({ projectId, title: t.title }));
      if (!r.ok) {
        error = r.error;
        break;
      }
      added++;
      fresh.current.set(r.songId, gen);
      patch(r.songId, { queued: true, file: t.file, fileName: t.file.name, projectId });
      if (generation.current !== gen) break; // made while Cancel all ran: it removes this one too
      queue.current.push({ projectId, songId: r.songId, file: t.file });
    }
    if (added > 0) {
      router.refresh(); // the new rows, at the end
      runQueue();
    }
    return { added, error };
  }

  // Up to 3 files at a time, started in order (#338); each one that ends starts the next. A failed one keeps its row's
  // error and Try again; the rest carry on. Unlike a row's own Upload, a finished one doesn't open its track: the
  // engineer stays where they are while the rest go up.
  function runQueue() {
    if (!mounted.current) return;
    const { start, rest } = startUploads(queue.current, running.current);
    queue.current = rest;
    for (const { songId, file } of start) {
      running.current++;
      attempted.current.set(songId, 1);
      patch(songId, { queued: false });
      void upload(songId, file)
        .then((ok) => {
          if (!ok || !mounted.current) return;
          patch(songId, IDLE);
          router.refresh();
        })
        .finally(() => {
          running.current--;
          runQueue();
        });
    }
  }

  const pending: PendingNew = { uploading: 0, waiting: 0, failed: 0 };
  for (const u of Object.values(uploads)) {
    if (!u.fileName || u.removing || u.projectId !== here_) continue;
    if (u.queued) pending.waiting++;
    else if (isBusy(u.phase)) pending.uploading++;
    else if (u.phase.name === "error") pending.failed++;
  }

  const value: Uploads = {
    get: (songId) => uploads[songId] ?? IDLE,
    send: (projectId, songId, file, next) => void send(projectId, songId, file, next),
    reset: (songId) => patch(songId, IDLE),
    addTracks,
    cancel: (songId) => remove(songId, true),
    stop,
    cancelAll,
    pending,
  };
  return <UploadsContext.Provider value={value}>{children}</UploadsContext.Provider>;
}

/** The project page's uploads (#329's drops): null outside the project layout. */
export function useProjectUploads() {
  return useContext(UploadsContext);
}

export function useTrackUpload(songId: string) {
  const uploads = useContext(UploadsContext);
  if (!uploads) throw new Error("useTrackUpload needs <TrackUploads> (the project layout)");
  return {
    ...uploads.get(songId),
    send: (projectId: string, file: File, next: number) => uploads.send(projectId, songId, file, next),
    reset: () => uploads.reset(songId),
    cancel: () => uploads.cancel(songId),
    stop: () => uploads.stop(songId),
  };
}

/** Deletes a track through DELETE /api/songs/:id (ADR 0016), as Delete track does; true once it's gone. */
async function deleteTrack(songId: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/songs/${songId}`, { method: "DELETE", headers: { "content-type": "application/json" } });
    return ((await res.json()) as { ok: boolean }).ok;
  } catch {
    return false;
  }
}
