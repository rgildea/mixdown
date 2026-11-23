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
 * `onSwitchFailed` gets the version the element holds, so the caller can switch back (PR #140 review).
 * `onSwitched` runs once a picked version has loaded and its position is back.
 *
 * `restoring` is true while the position is being put back, so the caller can ignore that seek.
 *
 * `srcVersion` is the version whose URL is on the element: it changes the moment the new URL goes on, before it
 * loads, so loudness matching (#91) can set that version's gain before any of its audio plays.
 */
export function useFreshAudioUrl(
  audioRef: RefObject<HTMLAudioElement | null>,
  versionId: string,
  initialUrl: string,
  on: { onSwitchFailed?: (playingVersionId: string) => void; onSwitched?: (versionId: string) => void } = {},
) {
  const [src, setSrc] = useState(initialUrl);
  const [failed, setFailed] = useState(false);
  const restoring = useRef(false);
  const [loaded, setLoaded] = useState(versionId);
  const loadedRef = useRef(versionId);
  const onRef = useRef(on);
  useEffect(() => {
    onRef.current = on;
  });
  // The version `src` belongs to; when the caller switches, it no longer matches `versionId`.
  const srcVersion = useRef(versionId);
  const [srcVersionState, setSrcVersion] = useState(versionId);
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

    /** The swapped-in URL has loaded: put the carried position and play state back. */
    function finish() {
      if (!audio) return;
      const c = carry.current;
      carry.current = null;
      const switched = loadedRef.current !== versionId;
      loadedRef.current = versionId;
      setLoaded(versionId);
      if (c) {
        restoring.current = true;
        audio.addEventListener("seeked", () => (restoring.current = false), { once: true });
        // A shorter version: stop at its end rather than past it.
        audio.currentTime = Number.isFinite(audio.duration) ? Math.min(c.at, audio.duration) : c.at;
        if (c.play) audio.play().catch(() => {});
      }
      if (switched) onRef.current.onSwitched?.(versionId);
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
        carry.current ??= { at: audio.currentTime, play: wantPlaying };
        srcVersion.current = versionId;
        setSrcVersion(versionId);
        onLoaded = () => {
          settle();
          finish();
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
          // A switch that never reached the element: go back to the version it holds. If that one is still
          // loading (a quick second switch overtook it), keep the carried position for it.
          const onFail = onRef.current.onSwitchFailed;
          if (srcVersion.current !== versionId && onFail) {
            if (srcVersion.current === loadedRef.current) carry.current = null;
            onFail(srcVersion.current);
          } else {
            carry.current = null;
            setFailed(true);
          }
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
    // Back on a version whose URL is on the element but hasn't finished loading (its listener went with the
    // switch that overtook it): finish it when it loads.
    else if (loadedRef.current !== versionId) {
      if (audio.readyState >= HTMLMediaElement.HAVE_METADATA) finish();
      else {
        busy = true;
        // That URL failing counts as this swap failing (onError), including a failure before this effect ran.
        pending = audio.currentSrc;
        onLoaded = () => {
          settle();
          finish();
        };
        audio.addEventListener("loadedmetadata", onLoaded, { once: true });
        if (audio.error) onError();
      }
    }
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

  return { src, failed, restoring, loaded, srcVersion: srcVersionState };
}
