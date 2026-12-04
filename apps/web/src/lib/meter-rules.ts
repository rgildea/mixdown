// The live meter (#191, ADR 0010 "Mastering stats"): what the player's meter bridge shows while a version plays. Pure,
// no DOM: the player feeds it the samples the browser is playing (before the match gain), and turns its numbers into
// bar lengths once per animation frame.
//
// The same measures as the Stats panel, over a moving window instead of the whole file: true peak per channel
// (BS.1770-4 Annex 2, 4× oversampled, the #190 filter) for the bars, and K-weighted momentary (400 ms) and short-term
// (3 s) loudness, ungated (EBU Tech 3341), for the readouts.
import { LoudnessMeter, toLufs, TruePeakMeter } from "@/lib/loudness-rules";

/** The bottom of the scale (dBFS): a bar is empty at or below it. */
export const METER_FLOOR_DB = -48;
/** The scale's marks, top to bottom, evenly spaced as drawn (#226 B mockups): desktop's vertical meter… */
export const DESKTOP_TICKS = [0, -6, -12, -24, -48] as const;
/** …and the phone's horizontal bars, which have room for −3. */
export const PHONE_TICKS = [0, -3, -6, -12, -24, -48] as const;

/** A bar falls 20 dB in 1.5 s (a common digital peak meter's return time, IEC 60268-18). */
export const FALL_DB_PER_S = 20 / 1.5;
/** The peak-hold tick waits this long before it falls too. */
export const HOLD_MS = 1500;
/** Above this a channel is "over" (the Stats panel's "Over 0" line, ADR 0010: above 0.0 dBTP). */
export const OVER_DBTP = 0;

/**
 * Where a level sits on a scale whose ticks are evenly spaced (0 = bottom, 1 = top): linear in dB between two ticks, so
 * the top of the scale, where masters live, gets most of the room. Empty at or below the lowest tick, full at or above 0.
 */
export function scalePosition(db: number, ticks: readonly number[]): number {
  const top = ticks[0];
  const bottom = ticks[ticks.length - 1];
  if (!(db > bottom)) return 0; // also NaN and −Infinity
  if (db >= top) return 1;
  const step = 1 / (ticks.length - 1);
  for (let i = 1; i < ticks.length; i++) {
    const hi = ticks[i - 1];
    const lo = ticks[i];
    if (db >= lo) return 1 - (i - 1) * step - ((hi - db) / (hi - lo)) * step;
  }
  return 0;
}

/** One channel's bar: its level and peak-hold tick in dBTP (−Infinity at rest), how long the tick has held, and over. */
export type Bar = { level: number; hold: number; heldMs: number; over: boolean };
export const REST: Bar = { level: -Infinity, hold: -Infinity, heldMs: 0, over: false };

/**
 * One animation frame of a bar's movement. `peakDb` is the channel's true peak since the last frame (−Infinity for
 * nothing new, as when paused). The bar rises at once and falls at FALL_DB_PER_S; the tick holds the highest level for
 * HOLD_MS, then falls at the same rate. "Over" sticks until the player clears it (a new play, or a click).
 */
export function settle(bar: Bar, peakDb: number, dtMs: number): Bar {
  const dt = Math.max(0, dtMs);
  const fall = (FALL_DB_PER_S * dt) / 1000;
  const peak = Number.isNaN(peakDb) ? -Infinity : peakDb;
  let level = Math.max(peak, bar.level - fall);
  let hold = bar.hold;
  let heldMs = bar.heldMs + dt;
  if (peak >= hold) {
    hold = peak;
    heldMs = 0;
  } else if (heldMs > HOLD_MS) {
    hold = Math.max(level, hold - fall);
  }
  // Below the scale there's nothing to draw; rest, so it doesn't fall forever.
  if (level <= METER_FLOOR_DB) level = -Infinity;
  if (hold <= METER_FLOOR_DB) hold = -Infinity;
  // As the Stats panel rounds it: over when it would read 0.1 dBTP or more, never at "0.0".
  return { level, hold, heldMs, over: bar.over || Math.round(peak * 10) / 10 > OVER_DBTP };
}

/**
 * The Peak readout: the highest true peak (dBTP) of the last HOLD_MS, whatever its level. Unlike the bars' tick it isn't
 * cut off at the bottom of the scale, so a −50 dBTP fade-out reads −50, and "−∞" means only that nothing but digital
 * silence came in that time. Fed once per frame with that frame's peak (−Infinity when nothing new came).
 */
export class PeakWindow {
  private frames: { at: number; db: number }[] = [];

  push(at: number, db: number) {
    if (!Number.isNaN(db) && db !== -Infinity) this.frames.push({ at, db });
    while (this.frames.length > 0 && this.frames[0].at < at - HOLD_MS) this.frames.shift();
  }

  /** The highest peak of the last HOLD_MS before `at`; −Infinity if there was none (digital silence). */
  value(at: number): number {
    let best = -Infinity;
    for (const f of this.frames) if (f.at >= at - HOLD_MS && f.db > best) best = f.db;
    return best;
  }

  clear() {
    this.frames = [];
  }
}

/** Linear amplitude → dB; −Infinity for silence. */
export const toDb = (linear: number) => (linear > 0 ? 20 * Math.log10(linear) : -Infinity);

/** Momentary loudness's window, in 100 ms blocks (400 ms), and short-term's (3 s), EBU Tech 3341. */
const MOMENTARY_BLOCKS = 4;
const SHORT_TERM_BLOCKS = 30;

/**
 * The signal side: fed the playing audio a block at a time (one array per channel, any length), it keeps each channel's
 * true peak since the last read and the K-weighted energy of the last 30 blocks of 100 ms. A mono file is one channel,
 * metered like the upload scan meters it.
 */
export class LiveMeter {
  private peaks: TruePeakMeter[];
  /** Only its K-weighting filter (`sample`): the windows are kept here. */
  private filter: LoudnessMeter;
  private readonly blockFrames: number;
  /** Energy (summed over channels) of the finished blocks, newest last, at most SHORT_TERM_BLOCKS. */
  private blocks: number[] = [];
  private sum = 0;
  private count = 0;

  constructor(
    private readonly sampleRate: number,
    readonly channels: number,
  ) {
    this.peaks = Array.from({ length: channels }, () => new TruePeakMeter(sampleRate, 1));
    this.filter = new LoudnessMeter(sampleRate, channels, 1, 1);
    this.blockFrames = Math.max(1, Math.round(sampleRate / 10));
  }

  /** The next frames: `data[c]` is channel c's samples, all the same length. Extra channels are ignored. */
  push(data: readonly Float32Array[]) {
    const channels = Math.min(this.channels, data.length);
    if (channels === 0) return;
    for (let c = 0; c < channels; c++) this.peaks[c].push(0, data[c]);
    const n = data[0].length;
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < channels; c++) this.sum += this.filter.sample(c, data[c][i]);
      if (++this.count === this.blockFrames) {
        this.blocks.push(this.sum / this.blockFrames);
        if (this.blocks.length > SHORT_TERM_BLOCKS) this.blocks.shift();
        this.sum = 0;
        this.count = 0;
      }
    }
  }

  /** Each channel's true peak (dBTP) since the last call, −Infinity if nothing came; then starts over. */
  takePeaks(): number[] {
    return this.peaks.map((p) => toDb(p.take()));
  }

  /** Momentary and short-term loudness (LUFS) of the latest finished blocks, null until the window has filled. */
  loudness(): { momentary: number | null; shortTerm: number | null } {
    const mean = (k: number) => (this.blocks.length >= k ? toLufs(this.blocks.slice(-k).reduce((a, e) => a + e, 0) / k) : null);
    return { momentary: mean(MOMENTARY_BLOCKS), shortTerm: mean(SHORT_TERM_BLOCKS) };
  }

  /** Forgets the windows and the filter's state (a seek or a version switch: what came before isn't what plays now). */
  reset() {
    this.peaks = this.peaks.map(() => new TruePeakMeter(this.sampleRate, 1));
    this.filter = new LoudnessMeter(this.sampleRate, this.channels, 1, 1);
    this.blocks = [];
    this.sum = 0;
    this.count = 0;
  }
}

/** A readout's text: "−7.9", "—" before there's a value, "−∞" for digital silence. A real minus sign, like timecodes. */
export function formatReadout(v: number | null): string {
  if (v === null || Number.isNaN(v)) return "—";
  if (v === -Infinity) return "−∞";
  return (Math.round(v * 10) / 10 + 0).toFixed(1).replace("-", "−");
}
