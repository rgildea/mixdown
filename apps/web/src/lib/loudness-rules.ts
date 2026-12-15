// Loudness for the waveform (ADR 0010, loudness amendment; spike #73; #65). Pure, no DOM: the upload
// scanner feeds it samples, the server validates with it, and the player turns its output into bar heights.
//
// Why loudness and not sample peaks: a limiter keeps a peak near 0 dBFS in almost every slice of a loud
// master, so peak bars are a flat block. K-weighted loudness (ITU-R BS.1770, the measure behind LUFS)
// still moves with the track's sections.

/** Stored per-slice loudness bounds (LUFS). −70 means silence (BS.1770's absolute gate). */
export const LOUDNESS_MIN = -70;
export const LOUDNESS_MAX = 6;
/** Stored whole-version sample peak bounds (dBFS, ADR 0010); float WAVs can exceed 0 dBFS. −120 = silence. */
export const PEAK_DBFS_MIN = -120;
export const PEAK_DBFS_MAX = 24;

type Biquad = { b0: number; b1: number; b2: number; a1: number; a2: number };

/**
 * K-weighting as two biquads (a high-shelf of about +4 dB above ~1.7 kHz, then a high-pass at ~38 Hz),
 * with coefficients derived for any sample rate the way libebur128 (MIT) does it. At 48 kHz they match
 * BS.1770's table.
 */
export function kWeighting(sampleRate: number): { shelf: Biquad; highpass: Biquad } {
  let f0 = 1681.974450955533;
  const G = 3.999843853973347;
  let Q = 0.7071752369554196;
  let K = Math.tan((Math.PI * f0) / sampleRate);
  const Vh = Math.pow(10, G / 20);
  const Vb = Math.pow(Vh, 0.4996667741545416);
  let a0 = 1 + K / Q + K * K;
  const shelf = {
    b0: (Vh + (Vb * K) / Q + K * K) / a0,
    b1: (2 * (K * K - Vh)) / a0,
    b2: (Vh - (Vb * K) / Q + K * K) / a0,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / Q + K * K) / a0,
  };
  f0 = 38.13547087602444;
  Q = 0.5003270373238773;
  K = Math.tan((Math.PI * f0) / sampleRate);
  a0 = 1 + K / Q + K * K;
  const highpass = { b0: 1, b1: -2, b2: 1, a1: (2 * (K * K - 1)) / a0, a2: (1 - K / Q + K * K) / a0 };
  return { shelf, highpass };
}

/** Mean square (K-weighted, summed over channels) → LUFS, before rounding. −Infinity for digital silence. */
export const toLufs = (meanSquare: number) => (meanSquare > 0 ? -0.691 + 10 * Math.log10(meanSquare) : -Infinity);
const fromLufs = (lufs: number) => (lufs > LOUDNESS_MIN ? Math.pow(10, (lufs + 0.691) / 10) : 0);

/** The stored form: clamped to −70…+6 and rounded to 0.1 (ADR 0010). */
export function roundLoudness(lufs: number): number {
  const clamped = Number.isFinite(lufs) ? Math.min(LOUDNESS_MAX, Math.max(LOUDNESS_MIN, lufs)) : LOUDNESS_MIN;
  return Math.round(clamped * 10) / 10;
}

/**
 * Per-slice K-weighted energy for one mix, fed in any chunking and channel order. Frame f goes to slice
 * floor(f · slices / frames), the same as the peaks, so loudness[i] and peaks[i] cover the same audio.
 * Channel weights are all 1.0 (BS.1770 for L/R; surround weights aren't applied, and our mixes are stereo).
 *
 * It also keeps the energy of every 100 ms block, for the version's integrated loudness (#114).
 *
 * The scanner calls `sample()` for every channel sample, in order within each channel, and `add()` with
 * the result; kept as plain arrays and inlined maths because it runs for every sample of a 500 MB file.
 */
export class LoudnessMeter {
  private readonly s: Biquad;
  private readonly h: Biquad;
  /** Per channel: shelf x1, x2, y1, y2, then high-pass x1, x2, y1, y2. */
  private readonly z: Float64Array;
  private readonly energy: Float64Array;
  /** K-weighted energy per 100 ms block (BS.1770 gating blocks are 4 of these, hopping by 1). */
  private readonly blocks: Float64Array;
  private readonly blockFrames: number;
  readonly slices: number;

  private readonly channels: number;
  private readonly frames: number;

  constructor(sampleRate: number, channels: number, frames: number, slices: number) {
    this.channels = channels;
    this.frames = frames;
    const { shelf, highpass } = kWeighting(sampleRate);
    this.s = shelf;
    this.h = highpass;
    this.z = new Float64Array(channels * 8);
    this.slices = Math.max(1, Math.min(slices, frames));
    this.energy = new Float64Array(this.slices);
    this.blockFrames = Math.max(1, Math.round(sampleRate / 10));
    this.blocks = new Float64Array(Math.ceil(frames / this.blockFrames));
  }

  /** The slice a frame belongs to. */
  slice(frame: number): number {
    return Math.floor((frame * this.slices) / this.frames);
  }

  /** One channel's next sample x (−1…1); returns its squared K-weighted value. */
  sample(channel: number, x: number): number {
    const { s, h, z } = this;
    const o = channel * 8;
    // A NaN or ±Infinity sample (float WAVs from a crashed render) would poison the filter state for the rest
    // of the file; count it as silence instead.
    if (!Number.isFinite(x)) x = 0;
    // Flush values below ~−600 dB to 0: in digital silence the filter state otherwise decays into subnormal
    // floats, which are many times slower on x86 (2 min of silence took a 30 ms chunk to 130 ms). libebur128
    // flushes denormals for the same reason.
    let y1 = s.b0 * x + s.b1 * z[o] + s.b2 * z[o + 1] - s.a1 * z[o + 2] - s.a2 * z[o + 3];
    z[o + 1] = z[o];
    z[o] = x;
    z[o + 3] = z[o + 2];
    if (y1 < 1e-30 && y1 > -1e-30) y1 = 0;
    z[o + 2] = y1;
    let y2 = y1 - 2 * z[o + 4] + z[o + 5] - h.a1 * z[o + 6] - h.a2 * z[o + 7]; // high-pass b = [1, −2, 1]
    z[o + 5] = z[o + 4];
    z[o + 4] = y1;
    z[o + 7] = z[o + 6];
    if (y2 < 1e-30 && y2 > -1e-30) y2 = 0;
    z[o + 6] = y2;
    return y2 * y2;
  }

  /** For tests: true when every filter's state is exactly 0 (flushed, not decaying through subnormals). */
  isSettled(): boolean {
    return this.z.every((v) => v === 0);
  }

  /** Adds one sample's (or frame's) squared K-weighted value to its slice and its 100 ms block. */
  add(slice: number, frame: number, energy: number) {
    this.energy[slice] += energy;
    this.blocks[Math.floor(frame / this.blockFrames)] += energy;
  }

  /** For tests: interleaved samples (−1…1), a whole number of frames, starting at `firstFrame`. */
  push(samples: ArrayLike<number>, firstFrame: number) {
    const ch = this.channels;
    for (let i = 0, f = firstFrame; i < samples.length; i += ch, f++) {
      let e = 0;
      for (let c = 0; c < ch; c++) e += this.sample(c, samples[i + c]);
      this.add(this.slice(f), f, e);
    }
  }

  /** Per-slice loudness in LUFS, stored form (−70…+6, 0.1 steps). */
  finish(): number[] {
    const { frames, slices } = this;
    // Frames in slice i: those f with i·frames/slices ≤ f < (i+1)·frames/slices.
    const first = (i: number) => Math.ceil((i * frames) / slices);
    return Array.from(this.energy, (e, i) => {
      const count = first(i + 1) - first(i);
      return roundLoudness(count > 0 ? toLufs(e / count) : -Infinity);
    });
  }

  /**
   * Integrated loudness (ITU-R BS.1770-4): mean energy of 400 ms blocks every 100 ms, gated at −70 LUFS
   * absolute and then 10 LU below the absolute-gated mean. Stored form (0.1 steps, ≤ +6), or null when
   * nothing passes the gate (digital silence, or a file shorter than 400 ms).
   */
  integrated(): number | null {
    const mean = this.blockMeans();
    const n = mean.length;
    const windows: number[] = [];
    for (let i = 0; i + 4 <= n; i++) windows.push((mean[i] + mean[i + 1] + mean[i + 2] + mean[i + 3]) / 4);
    const absolute = windows.filter((e) => toLufs(e) > LOUDNESS_MIN);
    if (absolute.length === 0) return null;
    const threshold = toLufs(absolute.reduce((a, e) => a + e, 0) / absolute.length) - 10;
    const relative = absolute.filter((e) => toLufs(e) > threshold);
    const lufs = toLufs(relative.reduce((a, e) => a + e, 0) / relative.length);
    return lufs > LOUDNESS_MIN ? roundLoudness(lufs) : null;
  }

  /** Mean square per 100 ms block (the last one may be short). */
  private blockMeans(): number[] {
    const { blocks, blockFrames, frames } = this;
    return Array.from(blocks, (e, i) => e / Math.min(blockFrames, frames - i * blockFrames));
  }

  /**
   * Short-term loudness (EBU Tech 3341): the mean energy of every 3 s window (30 of the 100 ms blocks), one every
   * 100 ms, ungated. Empty when the version is under 3 s.
   */
  private shortTerm(): number[] {
    if (this.frames < SHORT_TERM_BLOCKS * this.blockFrames) return [];
    const mean = this.blockMeans();
    const out: number[] = [];
    let sum = 0;
    for (let i = 0; i < mean.length; i++) {
      sum += mean[i];
      if (i >= SHORT_TERM_BLOCKS) sum -= mean[i - SHORT_TERM_BLOCKS];
      // max(): float drift in the running sum can't make silence negative.
      if (i >= SHORT_TERM_BLOCKS - 1) out.push(Math.max(0, sum) / SHORT_TERM_BLOCKS);
    }
    return out;
  }

  /**
   * The loudest short-term window, LUFS-S max (#190), stored form. Null under 3 s ("Too short") or when every window is
   * at or below −70 LUFS (silent).
   */
  shortTermMax(): number | null {
    const st = this.shortTerm();
    if (st.length === 0) return null;
    // A loop, not Math.max(...st): one window per 100 ms is over 65,536 arguments past ~1 h 49 min, which Safari refuses.
    let top = 0;
    for (const e of st) if (e > top) top = e;
    const lufs = toLufs(top);
    return lufs > LOUDNESS_MIN ? roundLoudness(lufs) : null;
  }

  /**
   * Loudness range, LRA (EBU Tech 3342, #190): the short-term windows above −70 LUFS, then those above 20 LU under their
   * energy mean; LRA is the 95th minus the 10th percentile of what's left, in LU. Rounded to 0.1, at most 70. Null under
   * 3 s or when silent, like LUFS-S max.
   */
  loudnessRange(): number | null {
    const absolute = this.shortTerm().filter((e) => toLufs(e) > LOUDNESS_MIN);
    if (absolute.length === 0) return null;
    const threshold = toLufs(absolute.reduce((a, e) => a + e, 0) / absolute.length) - 20;
    const gated = absolute
      .map(toLufs)
      .filter((l) => l > threshold)
      .sort((a, b) => a - b);
    const lra = quantile(gated, 0.95) - quantile(gated, 0.1);
    return Math.round(Math.min(LRA_MAX, Math.max(0, lra)) * 10) / 10;
  }
}

/** Short-term loudness's window, in 100 ms blocks (3 s, EBU Tech 3341). */
const SHORT_TERM_BLOCKS = 30;
/** Stored loudness range bounds (LU, ADR 0010 mastering stats). */
export const LRA_MAX = 70;

/** A whole version's sample peak (max |sample|, linear) → stored dBFS: −120…+24, 0.1 steps; silence is −120. */
export function toPeakDbfs(peak: number): number {
  const db = peak > 0 ? 20 * Math.log10(peak) : -Infinity;
  const clamped = Number.isFinite(db) ? Math.min(PEAK_DBFS_MAX, Math.max(PEAK_DBFS_MIN, db)) : db > 0 ? PEAK_DBFS_MAX : PEAK_DBFS_MIN;
  return Math.round(clamped * 10) / 10;
}

/** Stored true peak bounds (dBTP, ADR 0010 mastering stats); −120 = silence, like the sample peak. */
export const TRUE_PEAK_MIN = -120;
export const TRUE_PEAK_MAX = 30;
/** Stored DR bounds (TT method; clipped audio reads below 0, a square wave about −3). */
export const DR_MIN = -10;
export const DR_MAX = 60;

/**
 * BS.1770-4 Annex 2's interpolating filter for 4× oversampling: 48 taps as 4 phases of 12. Phase p's output at input
 * sample n is Σ_k TP_PHASES[p][k] · x[n − k]. Exported for the unit tests' unskipped reference.
 */
export const TP_PHASES: readonly (readonly number[])[] = [
  [0.001708984375, 0.010986328125, -0.0196533203125, 0.033203125, -0.0594482421875, 0.1373291015625, 0.97216796875, -0.102294921875, 0.047607421875, -0.026611328125, 0.0148925781250, -0.00830078125],
  [-0.0291748046875, 0.029296875, -0.0517578125, 0.089111328125, -0.166503906250, 0.465087890625, 0.77978515625, -0.2003173828125, 0.1015625, -0.0582275390625, 0.0330810546875, -0.0189208984375],
  [-0.0189208984375, 0.0330810546875, -0.0582275390625, 0.1015625, -0.2003173828125, 0.77978515625, 0.465087890625, -0.166503906250, 0.089111328125, -0.0517578125, 0.029296875, -0.0291748046875],
  [-0.00830078125, 0.0148925781250, -0.026611328125, 0.047607421875, -0.102294921875, 0.97216796875, 0.1373291015625, -0.0594482421875, 0.033203125, -0.0196533203125, 0.010986328125, 0.001708984375],
];
const TP_TAPS = 12;
/** The filter's worst-case gain: the largest Σ|h| over its phases. No output can exceed this × the largest |x| it reads. */
export const TP_MAX_GAIN = Math.max(...TP_PHASES.map((h) => h.reduce((a, c) => a + Math.abs(c), 0)));
/** Samples per stretch the skip test covers: short enough to skip most of a track, long enough to be cheap. */
const TP_STRETCH = 64;
/** From this rate up, BS.1770-4 asks for no oversampling (ADR 0010). */
const TP_NO_OVERSAMPLE_RATE = 176400;

/**
 * True peak (BS.1770-4 Annex 2, #190): each channel oversampled 4× and the largest absolute value kept, never below the
 * sample peak. Fed one channel's samples at a time, in any chunking; each channel keeps its last 11 samples so a peak
 * between two chunks is found. `finish()` runs the filter out over 11 zeros, so the end of the file is interpolated too.
 *
 * Exact shortcut (ADR 0010): an output reads only the 12 samples before it, so a stretch whose outputs read nothing
 * louder than `best / TP_MAX_GAIN` can't beat `best`, and is skipped without filtering. On a mastered track that's most of it.
 */
export class TruePeakMeter {
  private readonly history: Float64Array[];
  private readonly oversample: boolean;
  /** Largest |value| found so far, linear: oversampled outputs and the samples themselves. */
  private best = 0;
  private finished = false;

  constructor(sampleRate: number, channels: number) {
    this.oversample = sampleRate < TP_NO_OVERSAMPLE_RATE;
    this.history = Array.from({ length: channels }, () => new Float64Array(TP_TAPS - 1));
  }

  /** One channel's next samples (−1…1, float files can go past). NaN and ±Infinity count as silence, as in the meter. */
  push(channel: number, samples: ArrayLike<number>) {
    const hist = this.history[channel];
    const n = samples.length;
    if (n === 0) return;
    // x[-11..-1] are the history, x[0..n-1] the new samples.
    const x = new Float64Array(TP_TAPS - 1 + n);
    x.set(hist);
    for (let i = 0; i < n; i++) {
      const v = samples[i];
      x[TP_TAPS - 1 + i] = Number.isFinite(v) ? v : 0;
    }
    this.scan(x);
    hist.set(x.subarray(x.length - (TP_TAPS - 1)));
  }

  /** `x` = 11 samples of history, then new ones; finds the peak of the outputs at each new sample. */
  private scan(x: Float64Array) {
    const first = TP_TAPS - 1;
    for (let a = first; a < x.length; a += TP_STRETCH) {
      const b = Math.min(a + TP_STRETCH, x.length);
      // The stretch's own samples count as they are (true peak is never below the sample peak), and the outputs read
      // x[a − 11 .. b − 1].
      let reach = 0;
      for (let i = a - first; i < b; i++) {
        const v = x[i] < 0 ? -x[i] : x[i];
        if (v > reach) reach = v;
        if (i >= a && v > this.best) this.best = v;
      }
      if (!this.oversample || reach * TP_MAX_GAIN <= this.best) continue;
      for (let i = a; i < b; i++) {
        for (let p = 0; p < 4; p++) {
          const h = TP_PHASES[p];
          let y = 0;
          for (let k = 0; k < TP_TAPS; k++) y += h[k] * x[i - k];
          if (y < 0) y = -y;
          if (y > this.best) this.best = y;
        }
      }
    }
  }

  /**
   * The live meter's read (#191): the largest |value| since the last take, linear, then starts over. The history is
   * kept, so a peak between two reads is still found.
   */
  take(): number {
    const best = this.best;
    this.best = 0;
    return best;
  }

  /** The true peak in dBTP, stored form (−120…+30, 0.1 steps); −120 for silence. */
  finish(): number {
    if (!this.finished) {
      this.finished = true;
      // Run the filter out: the last samples' interpolations reach 11 samples past the end.
      for (let c = 0; c < this.history.length; c++) this.push(c, new Float64Array(TP_TAPS - 1));
    }
    const db = this.best > 0 ? 20 * Math.log10(this.best) : -Infinity;
    const clamped = Number.isFinite(db) ? Math.min(TRUE_PEAK_MAX, Math.max(TRUE_PEAK_MIN, db)) : TRUE_PEAK_MIN;
    return Math.round(clamped * 10) / 10;
  }
}

/**
 * Dynamic range by the "TT DR" method engineers know from DR meters (#190, ADR 0010), written DR8: per channel, 3 s
 * blocks of the raw samples (not K-weighted, not oversampled), each block's RMS (× √2, so a full-scale sine reads 0 dB)
 * and peak. A channel's DR is its second-highest block peak over all full blocks, over the RMS of its loudest 20 % of
 * blocks, in dB; the version's DR is the channels' mean, rounded. The partial last block doesn't count.
 */
export class DrMeter {
  private readonly blockFrames: number;
  /** Per channel: finished blocks' RMS² (× 2) and peaks, and the running block. */
  private readonly ch: { rms2: number[]; peaks: number[]; sum: number; peak: number; count: number }[];

  constructor(sampleRate: number, channels: number) {
    this.blockFrames = Math.max(1, Math.round(sampleRate * 3));
    this.ch = Array.from({ length: channels }, () => ({ rms2: [], peaks: [], sum: 0, peak: 0, count: 0 }));
  }

  /** One channel's next samples, in order. */
  push(channel: number, samples: ArrayLike<number>) {
    const c = this.ch[channel];
    const n = samples.length;
    const full = this.blockFrames;
    let { sum, peak, count } = c;
    for (let i = 0; i < n; i++) {
      let x = samples[i];
      if (!Number.isFinite(x)) x = 0;
      sum += x * x;
      const v = x < 0 ? -x : x;
      if (v > peak) peak = v;
      if (++count === full) {
        c.rms2.push((2 * sum) / full);
        c.peaks.push(peak);
        sum = 0;
        peak = 0;
        count = 0;
      }
    }
    c.sum = sum;
    c.peak = peak;
    c.count = count;
  }

  /** DR as a whole number within −10…60, or null under 6 s (fewer than 2 full blocks) or when silent. */
  finish(): number | null {
    const drs: number[] = [];
    for (const c of this.ch) {
      const n = c.rms2.length;
      if (n < 2) return null;
      const loudest = c.rms2.toSorted((a, b) => b - a).slice(0, Math.max(1, Math.round(n * 0.2)));
      const rms = Math.sqrt(loudest.reduce((a, e) => a + e, 0) / loudest.length);
      const second = c.peaks.toSorted((a, b) => b - a)[1];
      if (!(rms > 0) || !(second > 0)) continue; // a silent channel says nothing about dynamics
      drs.push(20 * Math.log10(second / rms));
    }
    if (drs.length === 0) return null;
    const dr = Math.round(drs.reduce((a, d) => a + d, 0) / drs.length);
    return Math.min(DR_MAX, Math.max(DR_MIN, dr)) + 0;
  }
}

/** "−9.4", "0.0": a level in LUFS or dBFS to one decimal, with a real minus sign like the design's timecodes. */
export const formatLevel = (v: number) => (Math.round(v * 10) / 10 + 0).toFixed(1).replace("-", "−");

/** The stored figures the Stats panel reads (#114, #190). Every one can be null: an older upload, or a file not measured. */
export type StatsInput = {
  integrated_lufs: number | null;
  sample_peak_dbfs: number | null;
  true_peak_dbtp: number | null;
  short_term_max_lufs: number | null;
  loudness_range_lu: number | null;
  dr: number | null;
  /** The version's length: tells "Too short" from "Silent" (a long file whose loudness never passes the −70 LUFS gate). */
  duration_ms?: number | null;
};

/** In tenths, so 0.1-step inputs give exact 0.1-step differences. */
const minusTenths = (a: number, b: number) => (Math.round(a * 10) - Math.round(b * 10)) / 10 + 0;

/**
 * PLR (peak to loudness) and PSR (peak to short-term), worked out when read, never stored (ADR 0010, #190): true peak
 * minus LUFS-I, and true peak minus LUFS-S max. Null where an input is.
 */
export function peakRatios(truePeak: number | null, integrated: number | null, shortTermMax: number | null) {
  return {
    plr: truePeak !== null && integrated !== null ? minusTenths(truePeak, integrated) : null,
    psr: truePeak !== null && shortTermMax !== null ? minusTenths(truePeak, shortTermMax) : null,
  };
}

export type StatRow = {
  /** Stable name, for tests and the help page's anchors later (#492). */
  key: string;
  label: string;
  /** The measure's short name after the label (LUFS-I, PLR…), or none. */
  measure?: string;
  value: string;
  /** "Over 0": a true peak above 0.0 dBTP, or a sample peak above 0.0 dBFS (only float files have one). */
  over?: boolean;
};
export type StatGroup = { title: "Loudness" | "Peaks" | "Dynamics"; rows: StatRow[] };

/**
 * The Stats panel's rows (#190, approved mockup): eight figures in three groups, every value with its unit and a real
 * minus sign, DR written DR8. Null when the version was never measured (no sample peak: a file the browser couldn't
 * scan). A silent version says "Silent" on every row; one uploaded before #190 (a sample peak but no true peak) keeps
 * every label and says "Not measured" on the new rows (`older`); a version too short for a figure says "Too short"
 * (LUFS-S max, LRA and PSR need 3 s, DR 6 s, LUFS-I 400 ms). A figure missing from a version long enough for it is
 * "Silent": its loudness never passed the −70 LUFS gate (room tone), as `matchGains` counts it too. Without a known
 * length, "Too short".
 */
export function masteringStats(v: StatsInput): { groups: StatGroup[]; older: boolean } | null {
  const sample = v.sample_peak_dbfs;
  if (sample === null) return null;
  const silent = sample <= PEAK_DBFS_MIN;
  const older = !silent && v.true_peak_dbtp === null;
  const { plr, psr } = peakRatios(v.true_peak_dbtp, v.integrated_lufs, v.short_term_max_lufs);
  const length = v.duration_ms ?? null;
  /** A figure: its value, or why there's none. `needsMs` is the least audio it can be measured on. */
  const shown = (n: number | null, show: (n: number) => string, needsMs: number, isNew = true) =>
    silent
      ? "Silent"
      : n !== null
        ? show(n)
        : older && isNew
          ? "Not measured"
          : length !== null && length >= needsMs
            ? "Silent"
            : "Too short";
  const tp = v.true_peak_dbtp;
  return {
    older,
    groups: [
      {
        title: "Loudness",
        rows: [
          { key: "integrated", label: "Integrated", measure: "LUFS-I", value: shown(v.integrated_lufs, (n) => `${formatLevel(n)} LUFS`, 400, false) },
          { key: "short-term-max", label: "Short-term max", measure: "LUFS-S", value: shown(v.short_term_max_lufs, (n) => `${formatLevel(n)} LUFS`, 3000) },
          { key: "loudness-range", label: "Loudness range", measure: "LRA", value: shown(v.loudness_range_lu, (n) => `${formatLevel(n)} LU`, 3000) },
        ],
      },
      {
        title: "Peaks",
        rows: [
          { key: "true-peak", label: "True peak", value: shown(tp, (n) => `${formatLevel(n)} dBTP`, 0), over: !silent && tp !== null && tp > 0 },
          { key: "sample-peak", label: "Sample peak", value: silent ? "Silent" : `${formatLevel(sample)} dBFS`, over: !silent && sample > 0 },
        ],
      },
      {
        title: "Dynamics",
        rows: [
          { key: "plr", label: "Peak to loudness", measure: "PLR", value: shown(plr, (n) => `${formatLevel(n)} dB`, 400) },
          { key: "psr", label: "Peak to short-term", measure: "PSR", value: shown(psr, (n) => `${formatLevel(n)} dB`, 3000) },
          { key: "dr", label: "Dynamic range", measure: "DR", value: shown(v.dr, (n) => `DR${n}`.replace("-", "−"), 6000) },
        ],
      },
    ],
  };
}

/** Display constants (ADR 0010): ~400 ms (momentary) window, 8–24 dB adaptive range, 12 % floor. */
const WINDOW_MS = 400;
const MIN_SPAN_DB = 8;
const MAX_SPAN_DB = 24;
const FLOOR = 0.12;

function quantile(sorted: number[], q: number): number {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];
}

/**
 * Bar heights (0–1) from stored per-slice loudness, for wavesurfer.
 * 1. Momentary loudness: the energy average of the slices within ~400 ms (the slice alone once slices
 *    are longer than that, i.e. tracks over ~13 min).
 * 2. A dB window anchored at the mix's own 99th percentile (full height) and reaching down by its spread
 *    (99th − 5th percentile), kept between 8 and 24 dB: a squashed master gets a narrow window so its
 *    sections show; the 8 dB minimum stops a steady quiet track's small wobble being stretched into noise.
 * 3. Mapped to 12–100 %; anything quieter than the window draws at 12 %, silence (≤ −70 LUFS) at 0.
 * Each mix is scaled to itself: a quiet piece fills the same height as a loud master.
 */
export function barHeights(loudness: readonly number[], durationMs: number): number[] {
  const n = loudness.length;
  if (n === 0) return [];
  const sliceMs = durationMs / n;
  const half = sliceMs > 0 ? Math.max(0, Math.round(WINDOW_MS / sliceMs / 2)) : 0;
  const energy = loudness.map(fromLufs);

  // Sliding-window mean with a running sum (2,000 slices, so this is cheap either way).
  const momentary = new Array<number>(n);
  let sum = 0;
  let lo = 0;
  let hi = -1;
  for (let i = 0; i < n; i++) {
    const from = Math.max(0, i - half);
    const to = Math.min(n - 1, i + half);
    while (hi < to) sum += energy[++hi];
    while (lo < from) sum -= energy[lo++];
    const mean = Math.max(0, sum) / (to - from + 1); // max(): float drift can't make silence negative
    momentary[i] = toLufs(mean);
  }

  const audible = momentary.filter((d) => d > LOUDNESS_MIN).sort((a, b) => a - b);
  if (audible.length === 0) return new Array<number>(n).fill(0);
  const top = quantile(audible, 0.99);
  const span = Math.min(MAX_SPAN_DB, Math.max(MIN_SPAN_DB, top - quantile(audible, 0.05)));
  const bottom = top - span;
  return momentary.map((d) => {
    if (!(d > LOUDNESS_MIN)) return 0;
    const t = Math.min(1, Math.max(0, (d - bottom) / span));
    return Math.round((FLOOR + (1 - FLOOR) * t) * 1000) / 1000;
  });
}

/** Loudness-matched playback (#91, #310, ADR 0010): a boost keeps the true peak at or under −1 dBTP and stops at +12 dB. */
export const MATCH_CEILING_DB = -1;
export const MATCH_MAX_BOOST_DB = 12;

type Measured = {
  id: string;
  version_number: number;
  integrated_lufs: number | null;
  sample_peak_dbfs: number | null;
  /** Absent or null on a version uploaded before #190: its sample peak stands in (ADR 0010, option A). */
  true_peak_dbtp?: number | null;
};

/** What matching does for one track (#310): the target, what set it, and each version's gain with its reason. */
export type Match = {
  /** The level every version plays at, LUFS-I. */
  target: number;
  /** One line on what set the target. */
  targetNote: string;
  /** By version id: the gain (dB, 0.1 steps) and why, in plain words. */
  versions: Record<string, { gain: number; reason: string }>;
  /** Versions whose sample peak stood in for a true peak they don't have (uploaded before #190), by number, oldest first. */
  standIn: number[];
};

/** "−1.0", "+0.7", "0.0" with a real minus sign (as on the timecodes). */
const signed = (tenths: number) => `${tenths > 0 ? "+" : tenths < 0 ? "−" : ""}${(Math.abs(tenths) / 10).toFixed(1)}`;
const CEILING = `${signed(MATCH_CEILING_DB * 10).replace(".0", "")} dBTP`; // "−1 dBTP"
const CAP = `+${MATCH_MAX_BOOST_DB} dB`; // "+12 dB"

/**
 * Per-version playback gains for loudness-matched switching (#91), computed at read time (never stored), with the
 * target and a reason per version for the player's panel (#310), so the words can't drift from the numbers.
 *
 * The rule (#310, RG 2026-11-29): the loudest version plays at 0 dB; each quieter one is raised to meet it, but only as
 * far as its headroom allows (true peak at or under C = −1 dBTP, at most B = +12 dB; #190 moved the ceiling from sample
 * peak to true peak); if one can't come all the way up, the louder ones are lowered to meet it. With L = integrated
 * loudness and P = true peak (the sample peak standing in on a version uploaded before #190), a version's headroom is
 * `h = min(max(0, C − P), B)` and the target `T = min(max L, min over versions of (L + h))`; each version plays at
 * `T − L`. The ceiling only limits boosts: a version played at 0 dB or lower can't clip from our gain.
 *
 * Applies only with 2+ versions that all have both numbers. Otherwise `gains` and `match` are null, and the versions
 * keeping it off are listed by number, oldest first: `silent` has a peak but no integrated loudness (digital silence or
 * under 400 ms: re-uploading won't change that), `unmeasured` lacks a measurement (uploaded before #114, a file the
 * browser couldn't decode, or a value dropped).
 *
 * The numbers are stored to 0.1 (ADR 0010); they're rounded to 0.1 here too and the sums done in tenths, so gains come
 * out in 0.1 dB steps, as shown, and "raised by all its headroom" or "at the target" are exact comparisons.
 */
export function matchGains(versions: readonly Measured[]): {
  gains: Record<string, number> | null;
  match: Match | null;
  unmeasured: number[];
  silent: number[];
} {
  const ok = (n: number | null): n is number => typeof n === "number" && Number.isFinite(n);
  const numbers = (keep: (v: Measured) => boolean) =>
    versions
      .filter(keep)
      .map((v) => v.version_number)
      .toSorted((a, b) => a - b);
  const silent = numbers((v) => ok(v.sample_peak_dbfs) && v.integrated_lufs === null);
  const unmeasured = numbers((v) => !ok(v.sample_peak_dbfs) || (!ok(v.integrated_lufs) && v.integrated_lufs !== null));
  if (versions.length < 2 || unmeasured.length > 0 || silent.length > 0) return { gains: null, match: null, unmeasured, silent };

  // In tenths of a dB.
  const vs = versions
    .map((v) => {
      const level = Math.round(v.integrated_lufs! * 10);
      const standIn = !ok(v.true_peak_dbtp ?? null);
      const peak = Math.round((standIn ? v.sample_peak_dbfs! : v.true_peak_dbtp!) * 10);
      const room = Math.min(Math.max(0, MATCH_CEILING_DB * 10 - peak), MATCH_MAX_BOOST_DB * 10);
      return { id: v.id, n: v.version_number, level, room, peak, standIn };
    })
    .toSorted((a, b) => a.n - b.n);
  const loudest = Math.max(...vs.map((v) => v.level));
  const reach = Math.min(...vs.map((v) => v.level + v.room));
  const target = Math.min(loudest, reach);
  const allEqual = vs.every((v) => v.level === loudest);
  // The version that holds the target down, when one does: the oldest that can't be raised past it.
  const limiter = target < loudest ? vs.find((v) => v.level + v.room === target)! : null;
  const capped = (v: { room: number }) => v.room === MATCH_MAX_BOOST_DB * 10;

  let targetNote: string;
  if (allEqual) targetNote = "Every version is already this loud.";
  else if (!limiter) targetNote = "The loudest version's level.";
  else if (limiter.room === 0)
    targetNote = `v${limiter.n}'s level: it already peaks ${limiter.peak > MATCH_CEILING_DB * 10 ? "above" : "at"} ${CEILING}, so it can't be raised.`;
  else if (capped(limiter)) targetNote = `v${limiter.n} raised by the most we boost, ${CAP}.`;
  else targetNote = `As loud as v${limiter.n} can be raised before its true peak passes ${CEILING}.`;

  const reasonFor = (v: (typeof vs)[number], gain: number): string => {
    if (gain < 0) {
      const l = limiter!;
      const why =
        l.room === 0 ? "which has no headroom" : capped(l) ? `which can be raised only ${CAP}` : `which has only ${signed(l.room).slice(1)} dB of headroom`;
      return `Lowered to meet v${l.n}, ${why}.`;
    }
    if (gain > 0) {
      if (gain < v.room) return "Raised to the target.";
      if (capped(v)) return "Raised by the most we boost.";
      return v.standIn
        ? `Raised by all its headroom: its sample peak now sits at ${signed(v.peak + gain)} dBFS.`
        : `Raised by all its headroom: its true peak now sits at ${signed(v.peak + gain)} dBTP.`;
    }
    if (allEqual) return "Already at the target.";
    if (v.level === loudest) return "Loudest version: plays as uploaded.";
    if (v.room === 0) return "Plays as uploaded: no headroom to raise it.";
    return "Already at the target.";
  };

  const byId: Match["versions"] = {};
  const gains: Record<string, number> = {};
  for (const v of vs) {
    const g = target - v.level;
    // + 0 turns a −0 into 0.
    gains[v.id] = g / 10 + 0;
    byId[v.id] = { gain: gains[v.id], reason: reasonFor(v, g) };
  }
  const standIn = vs.filter((v) => v.standIn).map((v) => v.n);
  return { gains, match: { target: target / 10, targetNote, versions: byId, standIn }, unmeasured, silent };
}

/** dB → linear amplitude, for a GainNode. */
export const dbToGain = (db: number) => Math.pow(10, db / 20);

/** "−4.2 dB", "+1.5 dB", "0.0 dB": the switch's offset label, with a real minus sign. */
export function formatGainDb(db: number): string {
  const r = Math.round(db * 10) / 10 + 0;
  return `${r > 0 ? "+" : r < 0 ? "−" : ""}${Math.abs(r).toFixed(1)} dB`;
}

const listVersions = (ns: readonly number[]) => {
  const names = ns.map((n) => `v${n}`);
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
};

/** The studio's note when matching is off because of unmeasured or silent versions (#91); null when there are none. */
export function unmeasuredNote({ unmeasured, silent }: { unmeasured: readonly number[]; silent: readonly number[] }): string | null {
  const parts: string[] = [];
  if (unmeasured.length > 0) {
    const one = unmeasured.length === 1;
    // No cause named (#311): a version uploaded before #114 and one the browser couldn't decode look the same here.
    // No re-upload advice: an upload always adds a new version, it never re-measures an old one.
    parts.push(`${listVersions(unmeasured)} ${one ? "has" : "have"} no loudness measurement.`);
  }
  if (silent.length > 0) {
    const one = silent.length === 1;
    parts.push(`${listVersions(silent)} ${one ? "is" : "are"} silent or too short to measure.`);
  }
  return parts.length === 0 ? null : `Loudness matching is off for this track: ${parts.join(" ")}`;
}
