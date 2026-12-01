"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { callAction, createMixUploader, isBusy, useUnloadWarning, type MixUploader, type UploadPhase } from "@/components/mix-upload";
import { trackHref } from "@/lib/project-rules";
import { createTrack } from "../actions";

/** One track's upload, as its row (or a single's player) shows it. */
export type TrackUpload = {
  phase: UploadPhase;
  /** The file being sent, kept for "Try again". */
  file: File | null;
  /** The number the next try gets after losing a race for one (#113): the label shows at least this. */
  floor: number;
  /** Added from files dropped on the page (#329): waiting its turn in the queue, uploads one at a time. */
  queued?: boolean;
  /** The file it came from, shown in its row until it's uploaded (#329 mockup 329-progress). */
  fileName?: string;
};

const IDLE: TrackUpload = { phase: { name: "idle" }, file: null, floor: 0, queued: false, fileName: undefined };

/** A new track to make from a file (#329): its title and the file to upload as its first version. */
export type NewTrack = { title: string; file: File };

type Uploads = {
  get: (songId: string) => TrackUpload;
  /** Sends `file` as the track's next version; `next` is the number its button showed. */
  send: (projectId: string, songId: string, file: File, next: number) => void;
  reset: (songId: string) => void;
  /**
   * Makes a track at the end of the project for each file, in order, then uploads them one at a time (#329). Resolves
   * once the tracks are made (or one couldn't be: the ones before it still upload), with the error if any.
   */
  addTracks: (projectId: string, tracks: NewTrack[]) => Promise<{ added: number; error: string | null }>;
};

/** The page and its selected track. */
const here = () => `${window.location.pathname}?song=${new URLSearchParams(window.location.search).get("song") ?? ""}`;

const UploadsContext = createContext<Uploads | null>(null);

/**
 * The project page's per-track uploads (#246), held in its layout so they outlive the page's rows. The track sheet sits
 * inside the player, which remounts on every track switch and every new version, so an upload's progress, error and
 * "Try again" kept in a row would vanish mid-upload. They carry on through Add track (also in this layout); leaving the
 * project (e.g. for Projects) cancels them.
 */
export function TrackUploads({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [uploads, setUploads] = useState<Record<string, TrackUpload>>({});
  const uploaders = useRef(new Map<string, MixUploader>());
  const attempted = useRef(new Map<string, number>());
  const mounted = useRef(true);
  // Tracks added from files (#329), waiting for their turn, and whether the queue is running.
  const queue = useRef<{ projectId: string; songId: string; file: File }[]>([]);
  const running = useRef(false);
  useUnloadWarning(Object.values(uploads).some((u) => isBusy(u.phase) || u.queued));

  useEffect(() => {
    mounted.current = true;
    const all = uploaders.current;
    return () => {
      mounted.current = false;
      for (const u of all.values()) u.abort();
    };
  }, []);

  const patch = (songId: string, p: Partial<TrackUpload> | ((u: TrackUpload) => Partial<TrackUpload>)) =>
    setUploads((all) => {
      const u = all[songId] ?? IDLE;
      return { ...all, [songId]: { ...u, ...(typeof p === "function" ? p(u) : p) } };
    });

  function uploaderFor(songId: string) {
    let u = uploaders.current.get(songId);
    if (!u) {
      u = createMixUploader({
        setPhase: (phase) => patch(songId, { phase }),
        alive: () => mounted.current,
        onRestart: () => patch(songId, { floor: (attempted.current.get(songId) ?? 0) + 1 }),
      });
      uploaders.current.set(songId, u);
    }
    return u;
  }

  async function send(projectId: string, songId: string, file: File, next: number) {
    attempted.current.set(songId, next);
    patch(songId, { file });
    // Where the engineer was when it started (page and selected track; not ?v or ?t): if they've since moved on, to
    // another track or to Add track (also in this layout), a finished upload doesn't pull them back.
    const from = here();
    if (!(await uploaderFor(songId).upload(songId, file))) return;
    patch(songId, IDLE);
    // Open the track on its new current version: drop any ?v=N (#87), then re-render with fresh data.
    if (here() === from && window.location.pathname === `/projects/${projectId}`) router.replace(trackHref(projectId, songId));
    router.refresh();
  }

  // One drop's tracks are made before the next drop's, so each drop's tracks stay together and in order.
  const making = useRef<Promise<unknown>>(Promise.resolve());
  function addTracks(projectId: string, tracks: NewTrack[]) {
    const run = making.current.then(() => makeTracks(projectId, tracks));
    making.current = run;
    return run;
  }

  async function makeTracks(projectId: string, tracks: NewTrack[]) {
    let added = 0;
    let error: string | null = null;
    for (const t of tracks) {
      if (!mounted.current) break; // left the project: make no more tracks that nothing would upload
      const r = await callAction(() => createTrack({ projectId, title: t.title }));
      if (!r.ok) {
        error = r.error;
        break;
      }
      added++;
      queue.current.push({ projectId, songId: r.songId, file: t.file });
      patch(r.songId, { queued: true, file: t.file, fileName: t.file.name });
    }
    if (added > 0) {
      router.refresh(); // the new rows, at the end
      void runQueue();
    }
    return { added, error };
  }

  // One file at a time, in order. A failed one keeps its row's error and Try again; the rest carry on. Unlike a row's
  // own Upload, a finished one doesn't open its track: the engineer stays where they are while the rest go up.
  async function runQueue() {
    if (running.current) return;
    running.current = true;
    while (mounted.current && queue.current.length > 0) {
      const { songId, file } = queue.current.shift()!;
      attempted.current.set(songId, 1);
      patch(songId, { queued: false });
      if (await uploaderFor(songId).upload(songId, file)) {
        patch(songId, IDLE);
        router.refresh();
      }
    }
    running.current = false;
  }

  const value: Uploads = {
    get: (songId) => uploads[songId] ?? IDLE,
    send: (projectId, songId, file, next) => void send(projectId, songId, file, next),
    reset: (songId) => patch(songId, IDLE),
    addTracks,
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
  };
}
