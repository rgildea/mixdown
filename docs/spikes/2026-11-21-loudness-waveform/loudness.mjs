// Spike #73: per-slice waveform measures for a loud master. Plain ES module, no dependencies, runs in
// Node and in the browser. NOT production code: it shows what the upload scanner (scan-audio.ts, ADR 0010)
// would have to add, and is checked against ffmpeg's ebur128 filter (see README.md).

/**
 * K-weighting from ITU-R BS.1770 as two biquads (high-shelf "pre-filter", then RLB high-pass), with
 * coefficients derived for any sample rate the same way libebur128 (MIT) does it. At 48 kHz they match
 * the table in BS.1770 to ~1e-9.
 */
export function kWeightingCoefficients(sampleRate) {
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

/**
 * Streams interleaved samples (any chunking) and accumulates, per slice:
 *  - peak: max |sample| over channels (what we store today)
 *  - sumSq: sum of squared samples over channels (for RMS)
 *  - kSumSq: sum over channels of squared K-weighted samples (for BS.1770 loudness; L/R weight 1.0)
 * plus K-weighted energy per 100 ms block, for standard momentary/short-term/integrated values.
 *
 * Cost per sample: one abs, two multiply-adds, and two biquads (10 mults). See README for timings.
 */
export function createAnalyzer({ sampleRate, channels, frames, slices }) {
  const { shelf: s, highpass: h } = kWeightingCoefficients(sampleRate);
  const buckets = Math.min(slices, frames);
  const peak = new Float32Array(buckets);
  const sumSq = new Float64Array(buckets);
  const kSumSq = new Float64Array(buckets);
  const sliceFrames = new Float64Array(buckets);
  const blockFrames = Math.round(sampleRate / 10);
  const blocks = new Float64Array(Math.ceil(frames / blockFrames));
  // Biquad state per channel: [x1, x2, y1, y2] for each stage (transposed direct form II would also do).
  const st = Array.from({ length: channels }, () => new Float64Array(8));
  let frame = 0;

  /** samples: interleaved, normalized -1..1, a whole number of frames. */
  function push(samples) {
    const n = samples.length;
    for (let i = 0; i < n; i += channels, frame++) {
      const b = Math.floor((frame * buckets) / frames);
      let max = 0;
      let sq = 0;
      let ksq = 0;
      for (let c = 0; c < channels; c++) {
        const x = samples[i + c];
        const a = x < 0 ? -x : x;
        if (a > max) max = a;
        sq += x * x;
        const z = st[c];
        const y1 = s.b0 * x + s.b1 * z[0] + s.b2 * z[1] - s.a1 * z[2] - s.a2 * z[3];
        z[1] = z[0]; z[0] = x; z[3] = z[2]; z[2] = y1;
        const y2 = h.b0 * y1 + h.b1 * z[4] + h.b2 * z[5] - h.a1 * z[6] - h.a2 * z[7];
        z[5] = z[4]; z[4] = y1; z[7] = z[6]; z[6] = y2;
        ksq += y2 * y2;
      }
      if (max > peak[b]) peak[b] = max;
      sumSq[b] += sq;
      kSumSq[b] += ksq;
      sliceFrames[b] += 1;
      blocks[(frame / blockFrames) | 0] += ksq;
    }
  }

  function finish() {
    const blockMs = blocks.length ? Array.from(blocks, (e, i) => e / Math.min(blockFrames, frames - i * blockFrames)) : [];
    return { sampleRate, channels, frames, buckets, peak, sumSq, kSumSq, sliceFrames, blockMeanSq: blockMs };
  }
  return { push, finish };
}

const LUFS = (meanSq) => (meanSq > 0 ? -0.691 + 10 * Math.log10(meanSq) : -Infinity);

/** BS.1770 integrated loudness and EBU Tech 3342 LRA from the 100 ms blocks, to check against ffmpeg. */
export function standardMeasures(a) {
  const B = a.blockMeanSq;
  const win = (n, hop) => {
    const out = [];
    for (let i = 0; i + n <= B.length; i += hop) {
      let e = 0;
      for (let j = i; j < i + n; j++) e += B[j];
      out.push(e / n);
    }
    return out;
  };
  const gated = (vals, rel) => {
    const abs = vals.filter((e) => LUFS(e) > -70);
    const mean = abs.reduce((s, e) => s + e, 0) / abs.length;
    const thr = LUFS(mean) + rel;
    return abs.filter((e) => LUFS(e) > thr);
  };
  const m = win(4, 1); // 400 ms, 75% overlap
  const g = gated(m, -10);
  const integrated = LUFS(g.reduce((s, e) => s + e, 0) / g.length);
  const st = gated(win(30, 1), -20)
    .map(LUFS)
    .sort((x, y) => x - y); // 3 s, 100 ms hop (ffmpeg uses the same hop)
  const pct = (p) => st[Math.min(st.length - 1, Math.round((p / 100) * (st.length - 1)))];
  return { integrated, lra: pct(95) - pct(10), lraLow: pct(10), lraHigh: pct(95) };
}

/**
 * Per-slice series, each centred on the slice. `windowMs` 0 = the slice itself.
 * Returns dB values (dBFS for peak/RMS, LUFS for loudness); -Infinity for digital silence.
 */
export function series(a, kind, windowMs = 0) {
  const n = a.buckets;
  const out = new Float64Array(n);
  if (kind === "peak") {
    for (let i = 0; i < n; i++) out[i] = a.peak[i] > 0 ? 20 * Math.log10(a.peak[i]) : -Infinity;
    return out;
  }
  const energy = kind === "rms" ? a.sumSq : a.kSumSq;
  const sliceMs = (a.frames / a.sampleRate / n) * 1000;
  const half = Math.max(0, Math.round(windowMs / sliceMs / 2));
  for (let i = 0; i < n; i++) {
    let e = 0;
    let f = 0;
    for (let j = Math.max(0, i - half); j <= Math.min(n - 1, i + half); j++) {
      e += energy[j];
      f += a.sliceFrames[j];
    }
    // RMS: mean square per channel (so a full-scale sine in both channels is -3 dBFS, as usual).
    if (kind === "rms") out[i] = e > 0 ? 10 * Math.log10(e / f / a.channels) : -Infinity;
    else out[i] = LUFS(e / f);
  }
  return out;
}

// ---- Display mappings: dB series -> bar heights 0..1 ----

export function quantile(values, q) {
  const v = Array.from(values).filter(Number.isFinite).sort((x, y) => x - y);
  if (!v.length) return -Infinity;
  return v[Math.min(v.length - 1, Math.max(0, Math.round(q * (v.length - 1))))];
}

/** Linear amplitude, as wavesurfer draws today (dB -> 0..1 amplitude). */
export const linear = (db) => Array.from(db, (d) => (Number.isFinite(d) ? Math.min(1, Math.pow(10, d / 20)) : 0));

/** #65 option 1: stretch each mix's own linear peaks from its 2nd..99th percentile to 10..100%. */
export function contrastStretch(db) {
  const lin = linear(db);
  const lo = quantile(lin, 0.02);
  const hi = quantile(lin, 0.99);
  return lin.map((v) => (v <= 0 ? 0 : hi > lo ? 0.1 + 0.9 * clamp((v - lo) / (hi - lo)) : 1));
}

/**
 * dB window anchored at the track's own loud end: `top` = its 99th percentile, `span` dB below that maps
 * to `floor`..1. Anything quieter (but not silent) is drawn at `floor`, so the bar stays visible.
 * The span is fixed in dB, so a steady quiet track draws as steady full bars, not stretched noise, while
 * a quiet intro inside a loud song stays visibly quieter.
 */
export function dbWindow(db, { span = 20, floor = 0.08, gate = -70, top = quantile(db, 0.99) } = {}) {
  return Array.from(db, (d) => {
    if (!Number.isFinite(d) || d <= gate) return 0;
    return floor + (1 - floor) * clamp((d - (top - span)) / span);
  });
}

/**
 * Like dbWindow, but the span adapts to the track: from its 99th percentile down to its 5th, kept between
 * `minSpan` and `maxSpan` dB. A squashed master (small spread) gets a narrow window so verse vs chorus
 * shows; a dynamic mix gets a wide one; `minSpan` stops a steady or quiet track (a solo guitar, room
 * noise) from having its last 1-2 dB of wobble stretched to full height.
 */
export function adaptiveWindow(db, { minSpan = 8, maxSpan = 24, floor = 0.12, gate = -70 } = {}) {
  const audible = Array.from(db).filter((d) => Number.isFinite(d) && d > gate);
  const top = quantile(audible, 0.99);
  const span = Math.min(maxSpan, Math.max(minSpan, top - quantile(audible, 0.05)));
  return dbWindow(db, { span, floor, gate, top });
}

const clamp = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
