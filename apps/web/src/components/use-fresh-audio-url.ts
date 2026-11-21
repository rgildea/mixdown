"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

// Signed playback URLs last 1 hour (src/lib/r2.ts). Re-sign a little before that, so seeks into
// unbuffered audio don't hit an expired URL.
const STALE_MS = 50 * 60 * 1000;
// A second error this soon after a refresh means a fresh URL didn't help: stop and say so.
const RETRY_GAP_MS = 30_000;

/**
 * The player's audio URL for this page view (#72). The page's first signed URL is kept (a re-render
 * must never swap it mid-playback). When it's about to expire (on play or seek) or the audio fails to
 * load, fetch a fresh one from GET /api/mixes/:id/playback and swap it in place, keeping the position
 * and whether it was playing. No page reload.
 *
 * `restoring` is true while the position is being put back, so the caller can ignore that seek.
 */
export function useFreshAudioUrl(audioRef: RefObject<HTMLAudioElement | null>, versionId: string, initialUrl: string) {
  const [src, setSrc] = useState(initialUrl);
  const [failed, setFailed] = useState(false);
  const restoring = useRef(false);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    let signedAt = Date.now();
    let lastRefresh = -Infinity;
    let busy = false;
    let wantPlaying = false;
    let cancelled = false;
    const stale = () => Date.now() - signedAt > STALE_MS;

    async function refresh() {
      if (busy || !audio) return;
      busy = true;
      lastRefresh = Date.now();
      const at = audio.currentTime;
      const play = wantPlaying;
      try {
        const res = await fetch(`/api/mixes/${versionId}/playback`, { cache: "no-store" });
        if (!res.ok) throw new Error(`playback URL: ${res.status}`);
        const { url } = (await res.json()) as { url: string };
        if (cancelled) return;
        signedAt = Date.now();
        audio.addEventListener(
          "loadedmetadata",
          () => {
            restoring.current = true;
            audio.addEventListener("seeked", () => (restoring.current = false), { once: true });
            audio.currentTime = at;
            if (play) audio.play().catch(() => {});
            busy = false;
          },
          { once: true },
        );
        // Signed in the same second, the URL can be identical: then reload the element ourselves.
        if (url === audio.currentSrc) audio.load();
        else setSrc(url);
        setFailed(false);
      } catch (e) {
        console.error(e);
        busy = false;
        if (!cancelled) setFailed(true);
      }
    }

    const onPlay = () => {
      wantPlaying = true;
      if (stale()) void refresh();
    };
    const onPause = () => {
      if (!busy) wantPlaying = false;
    };
    const onSeeking = () => {
      if (!restoring.current && stale()) void refresh();
    };
    const onError = () => {
      if (busy) return;
      if (Date.now() - lastRefresh < RETRY_GAP_MS) setFailed(true);
      else void refresh();
    };
    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("seeking", onSeeking);
    audio.addEventListener("error", onError);
    // The element may have failed before this effect ran (an expired URL on a restored tab).
    if (audio.error) onError();
    return () => {
      cancelled = true;
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("seeking", onSeeking);
      audio.removeEventListener("error", onError);
    };
  }, [audioRef, versionId]);

  return { src, failed, restoring };
}
