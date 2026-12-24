import "client-only";
import { useCallback, useEffect, useRef } from "react";
import type { DeckMedia } from "@/components/decoded-media";
import { atLoopEnd, LOOP_EDGE_MS, outsideRange, type LoopRange } from "@/lib/loop-rules";

/**
 * Loops `range` on the audible element while it isn't null (#548): each time playback reaches its end it goes back to
 * its start, and a seek that lands outside it calls `onLeave`.
 *
 * The end is checked on every frame, since "timeupdate" comes only ~4 times a second and would overshoot by up to
 * 250 ms; "timeupdate" is checked too, for a tab in the background, which gets no frames.
 *
 * `jump` is the loop's own seek, and `jumping` says one is under way, so a wrap never moves a draft comment's time.
 */
export function useLoop(audio: DeckMedia | null, range: LoopRange | null, onLeave: () => void) {
  // Where the loop's own seek is going, while it's under way. `early`: asked before the audio loaded anything, so its
  // events come only once it loads (an iPhone, before the first Play), and a seek made since may have replaced it.
  const own = useRef<{ ms: number; early: boolean } | null>(null);
  const leave = useRef(onLeave);
  useEffect(() => {
    leave.current = onLeave;
  });

  const jump = useCallback(
    (ms: number) => {
      if (!audio) return;
      own.current = { ms, early: audio.readyState === 0 };
      audio.currentTime = ms / 1000;
    },
    [audio],
  );
  const jumping = useCallback(() => {
    const o = own.current;
    if (!o || !audio) return false;
    return !o.early || Math.abs(audio.currentTime * 1000 - o.ms) <= LOOP_EDGE_MS;
  }, [audio]);

  // The loop's own seek is over once it lands. Another element (a version switch) never fires the last one's "seeked".
  useEffect(() => {
    own.current = null;
    if (!audio) return;
    const landed = () => void (own.current = null);
    audio.addEventListener("seeked", landed);
    return () => audio.removeEventListener("seeked", landed);
  }, [audio]);

  const atMs = range?.atMs ?? null;
  const endMs = range?.endMs ?? null;
  useEffect(() => {
    if (!audio || atMs === null || endMs === null) return;
    const loop = { atMs, endMs };
    // A seek is judged where it lands ("seeked"). Until then its time mustn't wrap: a seek past the end leaves the loop.
    let seeking = false;
    // The loop's own jump never leaves: it can land in a range this effect doesn't know yet (the decoded play-through
    // fires "seeked" at once, before the new range has rendered).
    let mine = false;
    const onSeeking = () => {
      seeking = true;
      mine = jumping();
    };
    const onSeeked = () => {
      seeking = false;
      if (!mine && outsideRange(loop, audio.currentTime * 1000)) leave.current();
    };
    const check = () => {
      // The element's own flag covers the moment before its "seeking" event arrives.
      if (seeking || (audio as Partial<HTMLMediaElement>).seeking || audio.paused) return;
      if (atLoopEnd(loop, audio.currentTime * 1000, audio.duration * 1000)) jump(atMs);
    };
    // Reached only when no check ran just before the end of the mix (a tab in the background): round again.
    const onEnded = () => {
      if (seeking) return;
      jump(atMs);
      audio.play().catch(() => {});
    };
    let frame = requestAnimationFrame(function tick() {
      check();
      frame = requestAnimationFrame(tick);
    });
    audio.addEventListener("seeking", onSeeking);
    audio.addEventListener("seeked", onSeeked);
    audio.addEventListener("timeupdate", check);
    audio.addEventListener("ended", onEnded);
    return () => {
      cancelAnimationFrame(frame);
      audio.removeEventListener("seeking", onSeeking);
      audio.removeEventListener("seeked", onSeeked);
      audio.removeEventListener("timeupdate", check);
      audio.removeEventListener("ended", onEnded);
    };
  }, [audio, atMs, endMs, jump, jumping]);

  return { jump, jumping };
}
