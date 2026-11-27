"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { createMixUploader, isBusy, useUnloadWarning, type MixUploader, type UploadPhase } from "@/components/mix-upload";
import { trackHref } from "@/lib/project-rules";

/** One track's upload, as its row (or a single's player) shows it. */
export type TrackUpload = {
  phase: UploadPhase;
  /** The file being sent, kept for "Try again". */
  file: File | null;
  /** The number the next try gets after losing a race for one (#113): the label shows at least this. */
  floor: number;
};

const IDLE: TrackUpload = { phase: { name: "idle" }, file: null, floor: 0 };

type Uploads = {
  get: (songId: string) => TrackUpload;
  /** Sends `file` as the track's next version; `next` is the number its button showed. */
  send: (projectId: string, songId: string, file: File, next: number) => void;
  reset: (songId: string) => void;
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
  useUnloadWarning(Object.values(uploads).some((u) => isBusy(u.phase)));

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

  const value: Uploads = {
    get: (songId) => uploads[songId] ?? IDLE,
    send: (projectId, songId, file, next) => void send(projectId, songId, file, next),
    reset: (songId) => patch(songId, IDLE),
  };
  return <UploadsContext.Provider value={value}>{children}</UploadsContext.Provider>;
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
