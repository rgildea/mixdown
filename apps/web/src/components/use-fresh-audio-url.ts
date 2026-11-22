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
 * Switching to another version (#87) is the same swap: when `versionId` changes, sign that version's URL
 * and carry the position over (clamped to the new length) and whether it was playing.
 *
 * `loaded` is the version the element is playing: during a switch it still names the old one, so the caller
 * can hold off posting. If the new version's URL can't be signed, nothing changes on the element and
 * `onSwitchFailed` gets the version still playing, so the caller can switch back (PR #140 review).
 *
 * `restoring` is true while the position is being put back, so the caller can ignore that seek.
 */
export function useFreshAudioUrl(
  audioRef: RefObject<HTMLAudioElement | null>,
  versionId: string,
  initialUrl: string,
  onSwitchFailed?: (playingVersionId: string) => void,
) {
  const [src, setSrc] = useState(initialUrl);
  const [failed, setFailed] = useState(false);
  const restoring = useRef(false);
  const [loaded, setLoaded] = useState(versionId);
  const onSwitchFailedRef = useRef(onSwitchFailed);
  useEffect(() => {
    onSwitchFailedRef.current = onSwitchFailed;
  }, [onSwitchFailed]);
  // The version `src` belongs to; when the caller switches, it no longer matches `versionId`.
  const srcVersion = useRef(versionId);
  // Where to put the playhead after a switch. Kept across a switch that's overtaken by another one (clicking
  // v2 then v3 quickly), so v3 starts where v1 was, not at v2's 0:00.
  const carry = useRef<{ at: number; play: boolean } | null>(null);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    let signedAt = Date.now();
    let lastRefresh = -Infinity;
    let busy = false; // a refresh is in flight: fetching a URL, or loading the swapped-in one
    let pending: string | null = null; // the fresh URL being swapped in, once we have it
    let onLoaded: (() => void) | null = null;
    let wantPlaying = !audio.paused;
    let cancelled = false;
    const stale = () => Date.now() - signedAt > STALE_MS;

    function settle() {
      if (onLoaded) audio?.removeEventListener("loadedmetadata", onLoaded);
      onLoaded = null;
      busy = false;
      pending = null;
    }

    async function refresh() {
      if (busy || !audio) return;
      busy = true;
      lastRefresh = Date.now();
      try {
        const res = await fetch(`/api/mixes/${versionId}/playback`, { cache: "no-store" });
        if (!res.ok) throw new Error(`playback URL: ${res.status}`);
        const { url: signed } = (await res.json()) as { url: string };
        // Compare in the browser's serialized form, as currentSrc reports it.
        const url = new URL(signed, document.baseURI).href;
        if (cancelled) return;
        signedAt = Date.now();
        // Read at the swap, not before the fetch: the old URL kept playing meanwhile.
        const { at, play } = carry.current ?? { at: audio.currentTime, play: wantPlaying };
        carry.current = { at, play };
        srcVersion.current = versionId;
        onLoaded = () => {
          settle();
          carry.current = null;
          setLoaded(versionId);
          restoring.current = true;
          audio.addEventListener("seeked", () => (restoring.current = false), { once: true });
          // A shorter version: stop at its end rather than past it.
          audio.currentTime = Number.isFinite(audio.duration) ? Math.min(at, audio.duration) : at;
          if (play) audio.play().catch(() => {});
        };
        audio.addEventListener("loadedmetadata", onLoaded, { once: true });
        pending = url;
        // Signed in the same second, the URL can be identical: then reload the element ourselves.
        if (url === audio.currentSrc) audio.load();
        else setSrc(url);
        setFailed(false);
      } catch (e) {
        console.error(e);
        settle();
        if (!cancelled) {
          carry.current = null;
          // A switch that never reached the element: the old version still plays, so go back to it.
          if (srcVersion.current !== versionId && onSwitchFailedRef.current) onSwitchFailedRef.current(srcVersion.current);
          else setFailed(true);
        }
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
      // Only an error from the fresh URL itself counts as the refresh failing. Until React puts it on the
      // element, an error is still the old URL's (and while fetching, that attempt reports its own failure).
      if (busy && (pending === null || audio.currentSrc !== pending)) return;
      if (pending !== null) {
        // The fresh URL failed too: stop and say so, instead of retrying in a loop.
        settle();
        carry.current = null;
        setFailed(true);
      } else if (Date.now() - lastRefresh < RETRY_GAP_MS) setFailed(true);
      else void refresh();
    };
    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("seeking", onSeeking);
    audio.addEventListener("error", onError);
    // A version switch: swap to its URL now.
    if (srcVersion.current !== versionId) void refresh();
    // The element may have failed before this effect ran (an expired URL on a restored tab).
    else if (audio.error) onError();
    return () => {
      cancelled = true;
      settle();
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("seeking", onSeeking);
      audio.removeEventListener("error", onError);
    };
  }, [audioRef, versionId]);

  return { src, failed, restoring, loaded };
}
