import "client-only";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { dbToGain } from "@/lib/loudness-rules";
import { canSetVolume, type PlaybackDeck } from "@/components/playback-deck";
import { DecodedMedia, type DeckMedia } from "@/components/decoded-media";

/** Long enough that a gain change can't click, short enough to sound instant (#91). */
const RAMP_S = 0.03;

/**
 * Per element (and the decoded play-through, #658): its source, its fade (the deck's crossfade at a switch, #159), then
 * its matched gain; and its send to the meter.
 */
type Graph = { source: AudioNode; fade: GainNode; match: GainNode; send: GainNode; heard: boolean };

/**
 * Where the live meter (#191) listens: the audible element's audio as the file has it, before the fade, the match gain
 * and the volume. Null until the context runs.
 */
export type MeterTap = { context: AudioContext; bus: GainNode };

/**
 * Test hooks: the e2e suite reads the matched GainNode from the element to check its value and tap it for signal, and the
 * fade node to tell which elements are audible (a routed element's `volume` stays 1: the fade carries the level).
 */
export type MatchedAudio = HTMLAudioElement & Hooks;
type Hooks = { __mixdownGain?: GainNode; __mixdownFade?: GainNode };

const noDeck = () => () => {};

function rampTo(p: AudioParam, ctx: BaseAudioContext, to: number) {
  const now = ctx.currentTime;
  p.cancelScheduledValues(now);
  p.setValueAtTime(p.value, now);
  p.linearRampToValueAtTime(to, now + RAMP_S);
}

/**
 * Loudness-matched playback (#91, ADR 0010) and the live meter's tap (#191). Each of the deck's audio elements plays
 * through MediaElementAudioSourceNode → fade GainNode → matched GainNode → speakers, at its own version's gain from
 * `gains` (dB by version id); with null (one version, or an unmeasured one) the matched gain stays at 0 dB. Since #191
 * the graph is built on every track, matched or not, because the meter needs the samples: each source also feeds a send,
 * and only the audible element's send is connected to the one bus that the meter reads (`tap`).
 *
 * The deck (#159) keeps one element per version heard, so each has its own source node (an element can only be
 * connected once) and the gain of the version it holds: a switch needs no gain change at all, only the deck's
 * crossfade on the fade nodes, which this hands it (`deck.fadeNode`).
 *
 * Browsers only let an AudioContext run after a user gesture, and the media "play" event may come too late to count
 * (WebKit). So the context is created and resumed inside the gesture itself: a press in the player (the waveform and
 * the transport, `[data-player]`), on every event the HTML spec counts as activation (mouse pointerdown,
 * touch pointerup/touchend, click, keydown). Only the player, so typing a comment doesn't start iOS's audio session.
 * Elements are routed into it only once the context is running: until then they play at their real level rather
 * than through a suspended context, which would be silence. Every Play resumes it again (iOS suspends it on calls
 * and Siri). An element can't be unplugged from Web Audio once routed, so turning matching off sets 0 dB rather
 * than removing the graph. Gain changes ramp over ~30 ms, including the step from real level when an element is
 * routed mid-playback. The context is closed on unmount (browsers cap how many a page may hold).
 *
 * Returns `unmatched`: true while the audible element is playing at its real level because it couldn't be routed yet,
 * so the switch can say so instead of showing a gain that isn't applied.
 *
 * Needs `crossorigin="anonymous"` on the elements and R2 CORS for this origin: without them the graph plays
 * silence, with no error (ADR 0003).
 */
export function useLoudnessMatch(deck: PlaybackDeck | null, gains: Record<string, number> | null) {
  const ctxRef = useRef<AudioContext | null>(null);
  const graphs = useRef(new Map<DeckMedia, Graph>());
  const target = useRef(gains);
  // A resume already tried while the page was hidden (reset when it's visible again). A ref: the statechange
  // listener outlives effect runs.
  const triedHidden = useRef(false);
  const applies = gains !== null;
  const [tap, setTap] = useState<MeterTap | null>(null);
  const bus = useRef<GainNode | null>(null);
  const snap = useSyncExternalStore(deck?.subscribe ?? noDeck, () => deck?.getSnapshot() ?? null, () => null);
  const [routed, setRouted] = useState<ReadonlySet<DeckMedia>>(() => new Set());
  const [playing, setPlaying] = useState(false);

  const gainOf = (el: DeckMedia) => {
    const id = deck?.versionOf(el);
    return dbToGain((id !== undefined ? target.current?.[id] : undefined) ?? 0);
  };

  // Follow the gains (and the deck: an element's version can change in the iOS fallback). Ramp each live node, to
  // 0 dB if matching stops applying. The decoded play-through, just joined to a track this page's gains don't name yet
  // (#658), keeps its level until the page shows that track: one change, not a dip to 0 dB and back.
  useEffect(() => {
    target.current = gains;
    for (const [el, g] of graphs.current) {
      const id = deck?.versionOf(el);
      if (gains && id !== undefined && !(id in gains)) continue;
      rampTo(g.match.gain, g.match.context, gainOf(el));
    }
  });

  useEffect(() => {
    if (!deck) return;
    let cancelled = false;
    const known = new Set<DeckMedia>();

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
        // suspends it while the track plays (iOS on lock or in the background), ask for it back: once routed, the
        // element is only audible through it.
        ctxRef.current.addEventListener("statechange", () => {
          const c = ctxRef.current;
          const audio = deck?.getSnapshot().audio;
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

    /** The meter hears the audible element only (during a switch's crossfade, two play). */
    function follow() {
      const audible = deck?.getSnapshot().audio;
      // Only the audible element's send is connected to the bus: a disconnected one isn't an input, so a stereo element
      // heard earlier can't widen the bus and make a mono version read as two channels (+3 LU).
      for (const [el, g] of graphs.current) {
        const heard = el === audible;
        if (heard === g.heard || !bus.current) continue;
        if (heard) g.send.connect(bus.current);
        else g.send.disconnect();
        g.heard = heard;
      }
    }

    /** Routes every element through its gains, once the context is actually running. */
    function route() {
      const ctx = ctxRef.current;
      if (cancelled || !deck || !ctx || ctx.state !== "running") return;
      if (!bus.current || bus.current.context !== ctx) {
        bus.current = ctx.createGain();
        setTap({ context: ctx, bus: bus.current });
      }
      let added = 0;
      for (const audio of deck.getSnapshot().elements as (DeckMedia & Hooks)[]) {
        if (graphs.current.has(audio)) continue;
        const fade = ctx.createGain();
        const match = ctx.createGain();
        const to = gainOf(audio);
        if (audio.paused) match.gain.value = to;
        else {
          // Already audible at real level: ramp from there, not a step.
          match.gain.setValueAtTime(1, ctx.currentTime);
          match.gain.linearRampToValueAtTime(to, ctx.currentTime + RAMP_S);
        }
        // The fade takes over from `volume` (a fade the deck made before routing may have left it lower, and it carries
        // the listener's volume, #105). Audible, or where `volume` is read-only and always 1 (iOS, iPadOS): the
        // listener's volume.
        fade.gain.value = audio.paused && canSetVolume() ? audio.volume : deck.volume;
        audio.volume = 1;
        // The decoded play-through is already Web Audio: its output is the source (#658).
        const source = audio instanceof DecodedMedia ? audio.output : ctx.createMediaElementSource(audio as HTMLAudioElement);
        source.connect(fade).connect(match).connect(ctx.destination);
        const send = ctx.createGain();
        source.connect(send);
        graphs.current.set(audio, { source, fade, match, send, heard: false });
        audio.__mixdownGain = match;
        audio.__mixdownFade = fade;
        added++;
      }
      follow();
      if (added) setRouted(new Set(graphs.current.keys()));
    }

    const onGesture = () => {
      context();
      route();
    };
    // A press in a player: the deck's elements sit outside it, at the top of the page (#432).
    const inPlayer = (e: Event) => e.target instanceof Element && e.target.closest("[data-player]") !== null;
    const onPress = (e: Event) => inPlayer(e) && onGesture();
    const onPointerDown = (e: PointerEvent) => e.pointerType === "mouse" && onPress(e);
    const onPointerUp = (e: PointerEvent) => e.pointerType !== "mouse" && onPress(e);
    const sync = () => setPlaying(!deck.getSnapshot().audio.paused);
    const onPlay = () => {
      sync();
      onGesture();
    };
    // Back in the foreground mid-track: resume a context the browser suspended while hidden.
    const onVisible = () => {
      if (document.visibilityState === "visible") triedHidden.current = false;
      const c = ctxRef.current;
      if (document.visibilityState === "visible" && c && c.state !== "running" && c.state !== "closed" && !deck.getSnapshot().audio.paused)
        c.resume().catch(() => {});
    };
    /** Listens to elements the deck added, routes them, and forgets the ones it released. */
    const onDeck = () => {
      const { elements } = deck.getSnapshot();
      for (const el of elements)
        if (!known.has(el)) {
          known.add(el);
          el.addEventListener("play", onPlay);
          el.addEventListener("pause", sync);
          if (!el.paused) onPlay(); // already playing when matching started to apply (a second version just uploaded)
        }
      for (const el of [...known])
        if (!elements.includes(el)) {
          known.delete(el);
          el.removeEventListener("play", onPlay);
          el.removeEventListener("pause", sync);
          const g = graphs.current.get(el);
          if (g) {
            g.match.disconnect();
            g.send.disconnect();
            if (el instanceof DecodedMedia) g.source.disconnect(); // an element's source dies with the element
            graphs.current.delete(el);
            delete (el as DeckMedia & Hooks).__mixdownGain;
            delete (el as DeckMedia & Hooks).__mixdownFade;
            setRouted(new Set(graphs.current.keys()));
          }
        }
      sync();
      route();
    };
    const scope = document;
    const gestures = [
      ["pointerdown", onPointerDown],
      ["pointerup", onPointerUp],
      ["touchend", onPress],
      ["click", onPress],
      ["keydown", onPress],
    ] as const;
    // Capture: the transport's own handlers can't stop it reaching us.
    for (const [type, fn] of gestures) scope.addEventListener(type, fn as EventListener, true);
    document.addEventListener("visibilitychange", onVisible);
    const unsubscribe = deck.subscribe(onDeck);
    deck.setRouting({
      context: () => (ctxRef.current?.state === "running" ? ctxRef.current : null),
      fade: (m) => graphs.current.get(m)?.fade,
      source: (m) => graphs.current.get(m)?.source,
    });
    onDeck();
    return () => {
      cancelled = true;
      unsubscribe();
      deck.setRouting(null);
      for (const [type, fn] of gestures) scope.removeEventListener(type, fn as EventListener, true);
      for (const el of known) {
        el.removeEventListener("play", onPlay);
        el.removeEventListener("pause", sync);
      }
      document.removeEventListener("visibilitychange", onVisible);
    };
    // gainOf reads refs only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deck]);

  // Close the context with the player; the elements go with it.
  useEffect(() => {
    const all = graphs.current;
    return () => {
      ctxRef.current?.close().catch(() => {});
      ctxRef.current = null;
      bus.current = null;
      setTap(null);
      for (const el of all.keys()) {
        delete (el as DeckMedia & Hooks).__mixdownGain;
        delete (el as DeckMedia & Hooks).__mixdownFade;
      }
      all.clear();
      setRouted(new Set());
    };
  }, [deck]);

  const audio = snap?.audio;
  return { unmatched: applies && playing && !(audio && routed.has(audio)), tap };
}
