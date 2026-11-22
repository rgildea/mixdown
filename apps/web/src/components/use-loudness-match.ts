"use client";

import { useEffect, useRef, type RefObject } from "react";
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
 * The graph is built on the first Play (browsers only start an AudioContext after a gesture) and resumed on every
 * Play after (iOS suspends it on interruptions). An element can't be unplugged from Web Audio once routed, so
 * turning matching off sets 0 dB rather than removing the graph. Gain changes ramp over ~30 ms: switching
 * versions mid-playback doesn't click.
 *
 * Needs `crossorigin="anonymous"` on the element and R2 CORS for this origin: without them the graph plays
 * silence, with no error (ADR 0003).
 */
export function useLoudnessMatch(audioRef: RefObject<HTMLAudioElement | null>, gainDb: number | null) {
  const graph = useRef<Graph | null>(null);
  const target = useRef(gainDb);
  const applies = gainDb !== null;

  // Follow the gain: ramp the live node, or remember it for when the graph is built.
  useEffect(() => {
    target.current = gainDb;
    const g = graph.current;
    if (!g || gainDb === null) return;
    const now = g.ctx.currentTime;
    g.gain.gain.cancelScheduledValues(now);
    g.gain.gain.setValueAtTime(g.gain.gain.value, now);
    g.gain.gain.linearRampToValueAtTime(dbToGain(gainDb), now + RAMP_S);
  }, [gainDb]);

  useEffect(() => {
    const audio = audioRef.current as MatchedAudio | null;
    if (!audio || !applies) return;
    const onPlay = () => {
      let g = graph.current;
      if (!g) {
        const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctx) return; // no Web Audio: plays at its real level
        // Safari: without this, the iPhone's silent switch mutes Web Audio (it doesn't mute <audio>).
        const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
        if (session) {
          try {
            session.type = "playback";
          } catch {}
        }
        const ctx = new Ctx();
        const gain = ctx.createGain();
        gain.gain.value = dbToGain(target.current ?? 0);
        ctx.createMediaElementSource(audio).connect(gain).connect(ctx.destination);
        g = graph.current = { ctx, gain };
        audio.__mixdownGain = gain;
      }
      if (g.ctx.state !== "running") g.ctx.resume().catch(() => {});
    };
    audio.addEventListener("play", onPlay);
    // Already playing when matching started to apply (a second version just uploaded): route it now.
    if (!audio.paused) onPlay();
    return () => audio.removeEventListener("play", onPlay);
  }, [audioRef, applies]);
}
