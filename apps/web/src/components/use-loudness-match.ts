"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { dbToGain } from "@/lib/loudness-rules";

/** Long enough that a gain change can't click, short enough to sound instant (#91). */
const RAMP_S = 0.03;

type Graph = { ctx: AudioContext; gain: GainNode };

/** Test hook: the e2e suite reads the GainNode from the element to check its value and tap it for signal. */
export type MatchedAudio = HTMLAudioElement & { __mixdownGain?: GainNode };

/**
 * Loudness-matched playback (#91, ADR 0010). With `gainDb` a number, the audio element plays through
 * MediaElementAudioSourceNode → GainNode → speakers at that gain; with null (one version, or an unmeasured one)
 * the element plays as it is, and no Web Audio graph is ever built.
 *
 * Browsers only let an AudioContext run after a user gesture, and the media "play" event may come too late to count
 * (WebKit). So the context is created and resumed inside the gesture itself: a press in the player (the waveform and
 * the native controls, `[data-player]`), on every event the HTML spec counts as activation (mouse pointerdown,
 * touch pointerup/touchend, click, keydown). Only the player, so typing a comment doesn't start iOS's audio session.
 * and the element is routed into it only once the context is running: until then it plays at its real level rather
 * than through a suspended context, which would be silence. Every Play resumes it again (iOS suspends it on calls
 * and Siri). An element can't be unplugged from Web Audio once routed, so turning matching off sets 0 dB rather
 * than removing the graph. Gain changes ramp over ~30 ms, including the step from real level when the element is
 * routed mid-playback: switching versions doesn't click. The context is closed on unmount (browsers cap how many a
 * page may hold).
 *
 * Returns `unmatched`: true while the element is playing at its real level because it couldn't be routed yet, so
 * the switch can say so instead of showing a gain that isn't applied.
 *
 * Needs `crossorigin="anonymous"` on the element and R2 CORS for this origin: without them the graph plays
 * silence, with no error (ADR 0003).
 */
export function useLoudnessMatch(audioRef: RefObject<HTMLAudioElement | null>, gainDb: number | null) {
  const ctxRef = useRef<AudioContext | null>(null);
  const graph = useRef<Graph | null>(null);
  const target = useRef(gainDb);
  // A resume already tried while the page was hidden (reset when it's visible again). A ref: the statechange
  // listener outlives effect runs.
  const triedHidden = useRef(false);
  const applies = gainDb !== null;
  const [routed, setRouted] = useState(false);
  const [playing, setPlaying] = useState(false);

  // Follow the gain: ramp the live node (to 0 dB if matching stops applying), or remember it for the graph.
  useEffect(() => {
    target.current = gainDb;
    const g = graph.current;
    if (!g) return;
    const now = g.ctx.currentTime;
    g.gain.gain.cancelScheduledValues(now);
    g.gain.gain.setValueAtTime(g.gain.gain.value, now);
    g.gain.gain.linearRampToValueAtTime(dbToGain(gainDb ?? 0), now + RAMP_S);
  }, [gainDb]);

  useEffect(() => {
    const audio = audioRef.current as MatchedAudio | null;
    if (!audio || !applies) return;
    let cancelled = false;

    /** The context, created on first need and resumed; call from a gesture where possible. */
    function context(): AudioContext | null {
      if (!ctxRef.current) {
        const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctx) return null; // no Web Audio: plays at its real level
        // Safari: without this, the iPhone's silent switch mutes Web Audio (it doesn't mute <audio>).
        const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
        if (session) {
          try {
            session.type = "playback";
          } catch {}
        }
        ctxRef.current = new Ctx();
        // However it comes to run (our resume, or the browser after an interruption), route then. And if the browser
        // suspends it while the song plays (iOS on lock or in the background), ask for it back: once routed, the
        // element is only audible through it.
        ctxRef.current.addEventListener("statechange", () => {
          const c = ctxRef.current;
          // While hidden, only once: if the browser keeps suspending it, don't flip it back and forth while locked.
          const hidden = document.visibilityState === "hidden";
          if (c && c.state !== "running" && c.state !== "closed" && audio && !audio.paused && !(hidden && triedHidden.current)) {
            if (hidden) triedHidden.current = true;
            c.resume().catch(() => {});
          }
          route();
        });
      }
      const ctx = ctxRef.current;
      if (ctx.state !== "running") ctx.resume().then(route, () => {});
      return ctx;
    }

    /** Routes the element through the gain, once the context is actually running. */
    function route() {
      const ctx = ctxRef.current;
      if (cancelled || !audio || !ctx || graph.current || ctx.state !== "running") return;
      const gain = ctx.createGain();
      const to = dbToGain(target.current ?? 0);
      if (audio.paused) gain.gain.value = to;
      else {
        // Already audible at real level: ramp from there, not a step.
        gain.gain.setValueAtTime(1, ctx.currentTime);
        gain.gain.linearRampToValueAtTime(to, ctx.currentTime + RAMP_S);
      }
      ctx.createMediaElementSource(audio).connect(gain).connect(ctx.destination);
      graph.current = { ctx, gain };
      audio.__mixdownGain = gain;
      setRouted(true);
    }

    const onGesture = () => {
      context();
      route();
    };
    const onPointerDown = (e: PointerEvent) => e.pointerType === "mouse" && onGesture();
    const onPointerUp = (e: PointerEvent) => e.pointerType !== "mouse" && onGesture();
    const onPlay = () => {
      setPlaying(true);
      onGesture();
    };
    const onPause = () => setPlaying(false);
    // Back in the foreground mid-song: resume a context the browser suspended while hidden.
    const onVisible = () => {
      if (document.visibilityState === "visible") triedHidden.current = false;
      const c = ctxRef.current;
      if (document.visibilityState === "visible" && c && c.state !== "running" && c.state !== "closed" && !audio.paused)
        c.resume().catch(() => {});
    };
    const scope = audio.closest("[data-player]") ?? audio;
    const gestures = [
      ["pointerdown", onPointerDown],
      ["pointerup", onPointerUp],
      ["touchend", onGesture],
      ["click", onGesture],
      ["keydown", onGesture],
    ] as const;
    // Capture: the native controls' own handlers can't stop it reaching us.
    for (const [type, fn] of gestures) scope.addEventListener(type, fn as EventListener, true);
    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);
    document.addEventListener("visibilitychange", onVisible);
    // Already playing when matching started to apply (a second version just uploaded): try now.
    if (!audio.paused) onPlay();
    return () => {
      cancelled = true;
      for (const [type, fn] of gestures) scope.removeEventListener(type, fn as EventListener, true);
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onPause);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [audioRef, applies]);

  // Close the context with the player; the element goes with it.
  useEffect(() => {
    const audio = audioRef.current as MatchedAudio | null;
    return () => {
      ctxRef.current?.close().catch(() => {});
      ctxRef.current = null;
      graph.current = null;
      if (audio) delete audio.__mixdownGain;
    };
  }, [audioRef]);

  return { unmatched: applies && playing && !routed };
}
