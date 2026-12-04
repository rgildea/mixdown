import "client-only";
import { useEffect, useRef } from "react";
import { cx } from "@/components/ui";
import type { MeterTap } from "@/components/use-loudness-match";
import { DESKTOP_TICKS, formatReadout, LiveMeter as Signal, PeakWindow, PHONE_TICKS, REST, scalePosition, settle, type Bar } from "@/lib/meter-rules";

/**
 * The audio thread's side, as source text so no bundler has to know about worklets: it copies what it hears into blocks
 * of 1,024 frames (about 21 ms) and posts them to the page (a silent block as its length only), only while the page
 * says the track is playing, which does the maths (`src/lib/meter-rules.ts`). Up to two
 * channels; a mono file is one.
 */
const TAP_SOURCE = `
class MixdownMeterTap extends AudioWorkletProcessor {
  constructor() {
    super(); this.buf = null; this.n = 0; this.sound = false; this.on = false;
    // The page turns it on while the track plays: paused, it neither copies nor posts.
    this.port.onmessage = (e) => { this.on = e.data === true; this.n = 0; this.sound = false; };
  }
  process(inputs) {
    if (!this.on) return true;
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const ch = Math.min(2, input.length);
    const len = input[0].length;
    if (!this.buf || this.buf.length !== ch) { this.buf = Array.from({ length: ch }, () => new Float32Array(1024)); this.n = 0; }
    for (let c = 0; c < ch; c++) this.buf[c].set(input[c], this.n);
    for (let c = 0; c < ch && !this.sound; c++) for (let i = 0; i < len; i++) if (input[c][i] !== 0) { this.sound = true; break; }
    this.n += len;
    if (this.n + len > 1024) {
      // Digital silence (paused, or a silent stretch) is posted as its length only: no copies, nothing to filter.
      if (this.sound) {
        const out = this.buf.map((b) => b.slice(0, this.n));
        this.port.postMessage(out, out.map((b) => b.buffer));
      } else this.port.postMessage(this.n);
      this.n = 0;
      this.sound = false;
    }
    return true;
  }
}
registerProcessor("mixdown-meter-tap", MixdownMeterTap);
`;

/** One module load per context (a context can't add the same processor twice). */
const loaded = new WeakMap<BaseAudioContext, Promise<void>>();
function loadTap(ctx: AudioContext): Promise<void> {
  let p = loaded.get(ctx);
  if (!p) {
    const url = URL.createObjectURL(new Blob([TAP_SOURCE], { type: "text/javascript" }));
    p = ctx.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
    loaded.set(ctx, p);
  }
  return p;
}

/** Readouts change 10 times a second (the loudness windows move in 100 ms blocks); the bars every frame. */
const READOUT_MS = 100;

/**
 * The live meter (#191, the #226 B meter bridge): L/R true-peak bars with peak-hold ticks, and Peak (dBTP), Short-term
 * and Momentary (LUFS) readouts. Beside the waveform well on desktop, two thin bars under it on a phone. Studio and
 * clients alike (ADR 0010): it reads the audio this browser is already playing, as the file has it (before the match
 * gain and the volume), so its peak agrees with the Stats panel.
 *
 * Moves without React: each frame writes CSS variables on the root and the readouts' text, so the card never
 * re-renders as the audio plays. Bars fall to rest when paused; readouts keep their last value, dimmed, and go back to
 * "—" on a seek or a version switch. Over (above 0.0 dBTP) stays red until the next play. Without Web Audio, or before
 * the browser lets the context run, it stays at rest.
 *
 * Decorative for screen readers except the readouts, which are plain text and not a live region (they'd talk
 * constantly).
 */
export function LiveMeter({ tap, audio }: { tap: MeterTap | null; audio: HTMLAudioElement | null }) {
  const root = useRef<HTMLDivElement>(null);
  const signal = useRef<Signal | null>(null);
  const bars = useRef<Bar[]>([REST, REST]);
  const peak = useRef(new PeakWindow());
  const draw = useRef<(() => void) | null>(null);
  // While paused the element sends silence, which mustn't fill the windows: a resumed track reads as if never stopped.
  const paused = useRef(true);
  const tapNode = useRef<AudioWorkletNode | null>(null);

  // The tap: a worklet node on the player's bus. Its blocks feed the signal side; a new channel count starts it over.
  useEffect(() => {
    if (!tap || typeof AudioWorkletNode === "undefined") return;
    const { context, bus } = tap;
    let node: AudioWorkletNode | null = null;
    let cancelled = false;
    loadTap(context)
      .then(() => {
        if (cancelled || context.state === "closed") return;
        node = new AudioWorkletNode(context, "mixdown-meter-tap", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
        node.port.onmessage = (e: MessageEvent<Float32Array[] | number>) => {
          const data = e.data;
          if (paused.current) return;
          if (typeof data === "number") {
            // Silence while playing: the windows still move (a silent stretch reads −∞, not the last loud value).
            if (!signal.current) return;
            signal.current.push(Array.from({ length: signal.current.channels }, () => new Float32Array(data)));
          } else {
            if (!signal.current || signal.current.channels !== data.length) signal.current = new Signal(context.sampleRate, data.length);
            signal.current.push(data);
          }
          draw.current?.();
        };
        bus.connect(node);
        tapNode.current = node;
        node.port.postMessage(!paused.current);
        // It outputs silence; connected so every browser keeps pulling it.
        node.connect(context.destination);
      })
      .catch(() => {}); // no worklets (old browsers): the meter rests
    return () => {
      cancelled = true;
      tapNode.current = null;
      if (node) {
        node.port.onmessage = null;
        try {
          bus.disconnect(node);
        } catch {}
        node.disconnect();
      }
    };
  }, [tap]);

  // The drawing loop, and the element's events: it runs while there's something to move.
  useEffect(() => {
    const node = root.current;
    if (!node) return;
    const el: HTMLDivElement = node;
    let frame = 0;
    let last = 0;
    let lastReadout = 0;
    const set = (name: string, v: number) => el.style.setProperty(name, String(v));
    const text = (part: string, v: string) => el.querySelectorAll(`[data-readout="${part}"]`).forEach((n) => (n.textContent = v));

    const clear = () => {
      signal.current?.reset();
      peak.current.clear();
      bars.current = [REST, REST];
      for (const part of ["peak", "short", "momentary"]) text(part, formatReadout(null));
      paint();
    };
    function paint() {
      const [l, r] = bars.current;
      for (const [side, b] of [["l", l], ["r", r]] as const) {
        set(`--meter-${side}-d`, scalePosition(b.level, DESKTOP_TICKS));
        set(`--meter-${side}-p`, scalePosition(b.level, PHONE_TICKS));
        set(`--meter-${side}h-d`, scalePosition(b.hold, DESKTOP_TICKS));
        set(`--meter-${side}h-p`, scalePosition(b.hold, PHONE_TICKS));
        set(`--meter-${side}h-o`, b.hold === -Infinity ? 0 : 1);
        el.toggleAttribute(`data-over-${side}`, b.over);
      }
    }
    function tick(now: number) {
      frame = 0;
      const dt = last ? now - last : 0;
      last = now;
      const s = signal.current;
      const peaks = s?.takePeaks() ?? [];
      const pl = peaks[0] ?? -Infinity;
      const pr = peaks.length > 1 ? peaks[1] : pl; // mono: both bars
      bars.current = [settle(bars.current[0], pl, dt), settle(bars.current[1], pr, dt)];
      peak.current.push(now, Math.max(pl, pr));
      paint();
      // Paused: the readouts keep their last values (dimmed), the ones to read.
      if (s && audio?.paused === false && now - lastReadout >= READOUT_MS) {
        lastReadout = now;
        const { momentary, shortTerm } = s.loudness();
        // Peak: the louder channel's highest of the last 1.5 s, below the scale too; "—" until the first blocks have come.
        const held = peak.current.value(now);
        text("peak", formatReadout(held === -Infinity && momentary === null ? null : held));
        text("short", formatReadout(shortTerm));
        text("momentary", formatReadout(momentary));
      }
      const resting = bars.current.every((b) => b.level === -Infinity && b.hold === -Infinity);
      if (!(audio?.paused !== false && resting)) frame = requestAnimationFrame(tick);
      else last = 0;
    }
    const start = () => {
      if (!frame) frame = requestAnimationFrame(tick);
    };
    draw.current = start;

    const onPlay = () => {
      paused.current = false;
      tapNode.current?.port.postMessage(true);
      el.removeAttribute("data-paused");
      bars.current = bars.current.map((b) => ({ ...b, over: false }));
      start();
    };
    const onPause = () => {
      paused.current = true;
      tapNode.current?.port.postMessage(false);
      el.setAttribute("data-paused", "");
      start();
    };
    // A new element (a version switch) or a seek: what came before isn't what plays now.
    clear();
    paused.current = audio?.paused !== false;
    tapNode.current?.port.postMessage(!paused.current);
    el.toggleAttribute("data-paused", paused.current);
    audio?.addEventListener("play", onPlay);
    audio?.addEventListener("pause", onPause);
    audio?.addEventListener("seeking", clear);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      draw.current = null;
      audio?.removeEventListener("play", onPlay);
      audio?.removeEventListener("pause", onPause);
      audio?.removeEventListener("seeking", clear);
    };
  }, [audio]);

  return (
    // shrink-0, and every readout a fixed width: values arriving mustn't move the meter or narrow the waveform (#510).
    <div ref={root} data-testid="live-meter" data-paused="" className="group/meter shrink-0">
      {/* Desktop: the meter bridge beside the well (96 px, the well's height), scale, L/R, readouts. */}
      <div className="hidden h-24 gap-3 sm:flex">
        <div aria-hidden="true" className="flex gap-1.5">
          <Scale ticks={DESKTOP_TICKS} vertical />
          <div className="flex flex-col gap-1">
            <div className="flex flex-1 gap-1.5">
              <VBar side="l" />
              <VBar side="r" />
            </div>
            <div className="flex gap-1.5 font-mono text-xs leading-3 text-subtle">
              <span className="w-2.5 text-center">L</span>
              <span className="w-2.5 text-center">R</span>
            </div>
          </div>
        </div>
        <dl className="flex w-28 flex-col justify-between">
          <Readout label="Peak" part="peak" unit="dBTP" />
          <Readout label="Short-term" part="short" unit="LUFS" />
          <Readout label="Momentary" part="momentary" unit="LUFS" />
        </dl>
      </div>
      {/* Phone: two thin bars under the well, the scale beneath, then the readouts in a row. */}
      <div className="flex flex-col gap-2 sm:hidden">
        <div aria-hidden="true" className="flex flex-col gap-1.5">
          <HBar side="l" />
          <HBar side="r" />
          <div className="pl-4">
            <Scale ticks={PHONE_TICKS} />
          </div>
        </div>
        <dl className="flex flex-wrap gap-x-3 gap-y-0.5">
          <Readout label="Peak" part="peak" unit="dBTP" inline />
          <Readout label="Short-term" part="short" unit="LUFS" inline />
          <Readout label="Momentary" part="momentary" unit="LUFS" inline />
        </dl>
      </div>
    </div>
  );
}

function Readout({ label, part, unit, inline = false }: { label: string; part: string; unit: string; inline?: boolean }) {
  return (
    <div className={cx("flex", inline ? "items-baseline gap-1.5" : "flex-col")}>
      <dt className="text-sm leading-4 text-subtle">{label}</dt>
      <dd className="font-mono text-sm leading-5 font-medium tabular-nums transition-opacity group-data-[paused]/meter:opacity-60">
        <span data-readout={part} className="inline-block min-w-[6ch] text-right">
          —
        </span> <span className={cx(inline && unit === "LUFS" && "sr-only")}>{unit}</span>
      </dd>
    </div>
  );
}

/** The scale's marks, evenly spaced: top to bottom beside the vertical bars, right to left under the horizontal ones. */
function Scale({ ticks, vertical = false }: { ticks: readonly number[]; vertical?: boolean }) {
  const step = 100 / (ticks.length - 1);
  return (
    <div className={cx("relative font-mono text-xs leading-3 text-faint", vertical ? "mb-4 w-6" : "h-3")}>
      {ticks.map((t, i) => (
        <span
          key={t}
          className={cx("absolute", vertical ? "right-0 -translate-y-1/2" : "translate-x-[-50%] first:translate-x-[-100%] last:translate-x-0")}
          style={vertical ? { top: `${i * step}%` } : { left: `${100 - i * step}%` }}
        >
          {t === 0 ? "0" : `−${-t}`}
        </span>
      ))}
    </div>
  );
}

const overFill = { l: "group-data-[over-l]/meter:bg-danger", r: "group-data-[over-r]/meter:bg-danger" } as const;

function VBar({ side }: { side: "l" | "r" }) {
  return (
    <div className="relative w-2.5 overflow-hidden rounded-[2px] bg-surface-sunken">
      <div className="absolute inset-0 origin-bottom bg-foreground" style={{ transform: `scaleY(var(--meter-${side}-d, 0))` }} />
      <div
        className={cx("absolute inset-x-0 h-0.5 bg-foreground", overFill[side])}
        style={{ bottom: `calc(var(--meter-${side}h-d, 0) * 100% - 2px)`, opacity: `var(--meter-${side}h-o, 0)` }}
      />
      <div className={cx("absolute inset-x-0 top-0 h-0.5", overFill[side])} />
    </div>
  );
}

function HBar({ side }: { side: "l" | "r" }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-2 font-mono text-xs leading-3 text-subtle">{side.toUpperCase()}</span>
      <div className="relative h-1.5 flex-1 overflow-hidden rounded-[2px] bg-surface-sunken">
        <div className="absolute inset-0 origin-left bg-foreground" style={{ transform: `scaleX(var(--meter-${side}-p, 0))` }} />
        <div
          className={cx("absolute inset-y-0 w-0.5 bg-foreground", overFill[side])}
          style={{ left: `calc(var(--meter-${side}h-p, 0) * 100% - 2px)`, opacity: `var(--meter-${side}h-o, 0)` }}
        />
        <div className={cx("absolute inset-y-0 right-0 w-0.5", overFill[side])} />
      </div>
    </div>
  );
}
