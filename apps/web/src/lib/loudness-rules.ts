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

  constructor(
    sampleRate: number,
    private readonly channels: number,
    private readonly frames: number,
    slices: number,
  ) {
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
    const { blocks, blockFrames, frames } = this;
    const n = blocks.length;
    // Mean square per 100 ms block (the last one may be short).
    const mean = Array.from(blocks, (e, i) => e / Math.min(blockFrames, frames - i * blockFrames));
    const windows: number[] = [];
    for (let i = 0; i + 4 <= n; i++) windows.push((mean[i] + mean[i + 1] + mean[i + 2] + mean[i + 3]) / 4);
    const absolute = windows.filter((e) => toLufs(e) > LOUDNESS_MIN);
    if (absolute.length === 0) return null;
    const threshold = toLufs(absolute.reduce((a, e) => a + e, 0) / absolute.length) - 10;
    const relative = absolute.filter((e) => toLufs(e) > threshold);
    const lufs = toLufs(relative.reduce((a, e) => a + e, 0) / relative.length);
    return lufs > LOUDNESS_MIN ? roundLoudness(lufs) : null;
  }
}

/** A whole version's sample peak (max |sample|, linear) → stored dBFS: −120…+24, 0.1 steps; silence is −120. */
export function toPeakDbfs(peak: number): number {
  const db = peak > 0 ? 20 * Math.log10(peak) : -Infinity;
  const clamped = Number.isFinite(db) ? Math.min(PEAK_DBFS_MAX, Math.max(PEAK_DBFS_MIN, db)) : db > 0 ? PEAK_DBFS_MAX : PEAK_DBFS_MIN;
  return Math.round(clamped * 10) / 10;
}

/** "−9.4", "0.0": a level in LUFS or dBFS to one decimal, with a real minus sign like the design's timecodes. */
export const formatLevel = (v: number) => (Math.round(v * 10) / 10 + 0).toFixed(1).replace("-", "−");

/**
 * The version's numbers in the player's Stats panel (#226, members only as #114's line was): integrated loudness and
 * sample peak, with real minus signs like the design's timecodes. Null when the version wasn't measured (an older upload,
 * a file the browser couldn't scan); a silent one has a peak but no loudness.
 */
export function loudnessStatRows(integratedLufs: number | null, samplePeakDbfs: number | null): { label: string; value: string }[] | null {
  if (samplePeakDbfs === null) return null;
  return [
    { label: "LUFS-I", value: integratedLufs === null ? "Silent" : formatLevel(integratedLufs) },
    { label: "Sample peak", value: `${formatLevel(samplePeakDbfs)} dBFS` },
  ];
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

/** Loudness-matched playback (#91, #310, ADR 0010): a boost keeps the peak at or under −1 dBFS and stops at +12 dB. */
export const MATCH_CEILING_DB = -1;
export const MATCH_MAX_BOOST_DB = 12;

type Measured = { id: string; version_number: number; integrated_lufs: number | null; sample_peak_dbfs: number | null };

/** What matching does for one track (#310): the target, what set it, and each version's gain with its reason. */
export type Match = {
  /** The level every version plays at, LUFS-I. */
  target: number;
  /** One line on what set the target. */
  targetNote: string;
  /** By version id: the gain (dB, 0.1 steps) and why, in plain words. */
  versions: Record<string, { gain: number; reason: string }>;
};

/** "−1.0", "+0.7", "0.0" with a real minus sign (as on the timecodes). */
const signed = (tenths: number) => `${tenths > 0 ? "+" : tenths < 0 ? "−" : ""}${(Math.abs(tenths) / 10).toFixed(1)}`;
const CEILING = `${signed(MATCH_CEILING_DB * 10).replace(".0", "")} dBFS`; // "−1 dBFS"
const CAP = `+${MATCH_MAX_BOOST_DB} dB`; // "+12 dB"

/**
 * Per-version playback gains for loudness-matched switching (#91), computed at read time (never stored), with the
 * target and a reason per version for the player's panel (#310), so the words can't drift from the numbers.
 *
 * The rule (#310, RG 2026-11-29): the loudest version plays at 0 dB; each quieter one is raised to meet it, but only as
 * far as its headroom allows (sample peak at or under C = −1 dBFS, at most B = +12 dB); if one can't come all the way
 * up, the louder ones are lowered to meet it. With L = integrated loudness and P = sample peak, a version's headroom is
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
      const room = Math.min(Math.max(0, MATCH_CEILING_DB * 10 - Math.round(v.sample_peak_dbfs! * 10)), MATCH_MAX_BOOST_DB * 10);
      return { id: v.id, n: v.version_number, level, room, peak: Math.round(v.sample_peak_dbfs! * 10) };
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
  else targetNote = `As loud as v${limiter.n} can be raised before its peak passes ${CEILING}.`;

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
      return `Raised by all its headroom: its peak now sits at ${signed(v.peak + gain)} dBFS.`;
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
  return { gains, match: { target: target / 10, targetNote, versions: byId }, unmeasured, silent };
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
