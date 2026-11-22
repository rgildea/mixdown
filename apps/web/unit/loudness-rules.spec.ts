// Loudness for the waveform (#65, ADR 0010 loudness amendment): the K-weighted meter the upload scanner
// runs, and the bar heights the player draws from what it stored.
import { expect, test } from "@playwright/test";
import { barHeights, formatLoudnessStats, LoudnessMeter, roundLoudness, toPeakDbfs } from "../src/lib/loudness-rules";

/** Interleaved stereo (or mono) sine at `dbfs`, `seconds` long. */
function sine(sampleRate: number, seconds: number, dbfs: number, channels = 2, hz = 1000): Float32Array {
  const frames = Math.round(sampleRate * seconds);
  const amp = Math.pow(10, dbfs / 20);
  const out = new Float32Array(frames * channels);
  for (let f = 0; f < frames; f++) {
    const v = amp * Math.sin((2 * Math.PI * hz * f) / sampleRate);
    for (let c = 0; c < channels; c++) out[f * channels + c] = v;
  }
  return out;
}

function concat(...parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Runs the meter over interleaved samples in uneven chunks, like the scanner's file slices. */
function meter(samples: Float32Array, sampleRate: number, slices: number, channels = 2): LoudnessMeter {
  const frames = samples.length / channels;
  const m = new LoudnessMeter(sampleRate, channels, frames, slices);
  const chunkFrames = 7919; // a prime, so chunk edges never line up with slice edges
  for (let f = 0; f < frames; f += chunkFrames) {
    m.push(samples.subarray(f * channels, Math.min(frames, f + chunkFrames) * channels), f);
  }
  return m;
}
const measure = (samples: Float32Array, sampleRate: number, slices: number, channels = 2) =>
  meter(samples, sampleRate, slices, channels).finish();

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

for (const rate of [44100, 48000, 96000]) {
  test(`a 1 kHz sine at −20 dBFS in both channels reads −20 LUFS at ${rate / 1000} kHz (BS.1770's own check)`, () => {
    const loudness = measure(sine(rate, 4, -20), rate, 40);
    // Skip the first slice: the filters take a few ms to settle from silence.
    for (const l of loudness.slice(1)) expect(Math.abs(l - -20)).toBeLessThanOrEqual(0.1);
  });
}

for (const rate of [44100, 48000, 96000]) {
  test(`integrated loudness (#114): a 1 kHz sine at −20 dBFS in both channels is −20.0 LUFS at ${rate / 1000} kHz`, () => {
    expect(meter(sine(rate, 5, -20), rate, 2000).integrated()).toBe(-20);
  });
}

test("integrated loudness gates out quiet passages: 10 s at −20 plus 10 s at −40 still reads about −20", () => {
  // The −40 part is 20 LU below the absolute-gated mean (about −23), so the −10 LU relative gate drops it.
  // The few 400 ms windows straddling the change pass the gate and pull the value to −20.1.
  const lufs = meter(concat(sine(48000, 10, -20), sine(48000, 10, -40)), 48000, 2000).integrated()!;
  expect(lufs).toBe(-20.1);
  // Without gating (a plain energy mean) it would be about −23.
});

test("integrated loudness of digital silence, or of anything under 400 ms, is null", () => {
  expect(meter(new Float32Array(48000 * 2 * 3), 48000, 2000).integrated()).toBeNull();
  expect(meter(sine(48000, 2, -75), 48000, 2000).integrated()).toBeNull(); // below the −70 LUFS gate
  expect(meter(sine(48000, 0.3, -20), 48000, 2000).integrated()).toBeNull();
});

test("toPeakDbfs: a known sample peak is exact to 0.1 dB, clamped to −120…+24", () => {
  expect(toPeakDbfs(1)).toBe(0);
  expect(toPeakDbfs(0.5)).toBe(-6);
  expect(toPeakDbfs(Math.pow(10, -0.3 / 20))).toBe(-0.3);
  expect(toPeakDbfs(2)).toBe(6); // float WAVs can go over 0 dBFS
  expect(toPeakDbfs(0)).toBe(-120);
  expect(toPeakDbfs(1e-9)).toBe(-120);
  expect(toPeakDbfs(1e6)).toBe(24);
  expect(toPeakDbfs(Infinity)).toBe(24);
});

test("formatLoudnessStats: mono-friendly numbers with real minus signs, and the older-version and silence cases", () => {
  expect(formatLoudnessStats(-9.4, -0.3)).toBe("−9.4 LUFS · −0.3 dBFS");
  expect(formatLoudnessStats(-14, 0)).toBe("−14.0 LUFS · 0.0 dBFS");
  expect(formatLoudnessStats(null, -120)).toBe("Silent · −120.0 dBFS");
  expect(formatLoudnessStats(null, null)).toBe("Not measured");
  expect(formatLoudnessStats(-9.4, null)).toBe("Not measured");
});

test("mono counts one channel, so the same sine reads 3 LU quieter (BS.1770 sums channels)", () => {
  const loudness = measure(sine(48000, 2, -20, 1), 48000, 20, 1);
  for (const l of loudness.slice(1)) expect(Math.abs(l - -23)).toBeLessThanOrEqual(0.1);
});

test("K-weighting: deep bass counts less than the presence range at the same level", () => {
  const bass = median(measure(sine(48000, 2, -20, 2, 40), 48000, 20));
  const presence = median(measure(sine(48000, 2, -20, 2, 4000), 48000, 20));
  expect(presence - bass).toBeGreaterThan(3);
});

test("the meter fills exactly the requested slices, fewer only when the file has fewer frames", () => {
  expect(measure(sine(48000, 1, -20), 48000, 2000)).toHaveLength(2000);
  expect(measure(sine(48000, 0.001, -20), 48000, 2000)).toHaveLength(48);
});

test("a NaN or Infinity sample (float WAV) doesn't blank the rest of the mix", () => {
  const bad = sine(48000, 2, -20);
  bad[2 * 48000] = NaN;
  bad[2 * 48000 + 3] = Infinity;
  const loudness = measure(concat(sine(48000, 1, -20), bad), 48000, 30);
  for (const l of loudness.slice(1)) expect(Math.abs(l - -20)).toBeLessThanOrEqual(0.2);
});

test("after a long silence the filter state is exactly 0 (no subnormals), and tone reads −20 again", () => {
  const meter = new LoudnessMeter(48000, 2, 48000 * 22, 220);
  meter.push(sine(48000, 1, -20), 0);
  expect(meter.isSettled()).toBe(false);
  meter.push(new Float32Array(48000 * 2 * 20), 48000);
  // Without the 1e-30 flush the state decays through subnormal floats (slow on x86) and never reaches 0 here.
  expect(meter.isSettled()).toBe(true);
  meter.push(sine(48000, 1, -20), 48000 * 21);
  const loudness = meter.finish();
  expect(loudness.slice(20, 200).every((l) => l === -70)).toBe(true);
  expect(Math.abs(loudness[215] - -20)).toBeLessThanOrEqual(0.1);
});

test("digital silence is stored as −70 and draws as zero-height bars", () => {
  const loudness = measure(new Float32Array(48000 * 2 * 3), 48000, 300);
  expect(new Set(loudness)).toEqual(new Set([-70]));
  expect(barHeights(loudness, 3000).every((h) => h === 0)).toBe(true);
});

test("a loud constant signal with a quiet section gives visibly different bar heights", () => {
  const rate = 44100;
  // 20 s loud, 10 s quiet (−20 dB), 20 s loud: the shape a limited master's breakdown has.
  const samples = concat(sine(rate, 20, -6), sine(rate, 10, -26), sine(rate, 20, -6));
  const heights = barHeights(measure(samples, rate, 500), 50_000);
  const loud = median(heights.slice(20, 180));
  const quiet = median(heights.slice(220, 280));
  expect(loud).toBeGreaterThan(0.95);
  expect(quiet).toBeLessThan(0.5);
  expect(quiet).toBeGreaterThan(0); // still drawn, at the floor or above
});

test("a steady quiet signal draws steady full bars, not stretched noise", () => {
  // −45 dBFS with ±1 dB of slow wobble: the 8 dB minimum window keeps the wobble small on screen.
  const loudness = Array.from({ length: 1000 }, (_, i) => -48 + Math.sin(i / 7));
  const heights = barHeights(loudness, 180_000);
  expect(Math.min(...heights)).toBeGreaterThan(0.75);
  expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(0.25);
});

test("the window follows the mix's spread (99th to 5th percentile), kept within 8–24 dB", () => {
  const steps = (...levels: number[]) => levels.flatMap((l) => Array(300).fill(l));
  // A 12 dB spread: the window is 12 dB, so the middle level draws halfway up (0.12 + 0.88 × 6/12).
  expect(barHeights(steps(-10, -16, -22), 600_000)[450]).toBeCloseTo(0.56, 2);
  // A 30 dB spread is capped at 24 dB: −28 LUFS sits 6 dB above the window's bottom.
  expect(barHeights(steps(-10, -28, -40), 600_000)[450]).toBeCloseTo(0.12 + 0.88 * (6 / 24), 2);
  // A 3 dB spread is widened to 8 dB: the quieter half isn't pushed down to the floor.
  expect(barHeights(steps(-10, -13), 600_000)[450]).toBeCloseTo(0.12 + 0.88 * (5 / 8), 2);
});

test("bars average ~400 ms of neighbours, so a one-slice dropout doesn't draw as a gap", () => {
  // 100 ms slices: the window spans the slice and two neighbours on each side.
  const loudness = Array(100).fill(-10);
  loudness[50] = -70;
  const heights = barHeights(loudness, 10_000);
  expect(heights[50]).toBeGreaterThan(0.12);
  expect(heights[50]).toBeLessThan(heights[40]);
});

test("slices longer than 400 ms (very long songs) are drawn on their own", () => {
  const loudness = Array(100).fill(-10);
  loudness[50] = -70;
  expect(barHeights(loudness, 100_000)[50]).toBe(0); // 1 s slices
});

test("silence inside a song stays at zero; empty input gives no bars", () => {
  const loudness = [...Array(20).fill(-70), ...Array(80).fill(-12)];
  const heights = barHeights(loudness, 10_000);
  expect(heights.slice(0, 15).every((h) => h === 0)).toBe(true);
  expect(barHeights([], 1000)).toEqual([]);
});

test("roundLoudness clamps to −70…+6, rounds to 0.1, and maps −Infinity and NaN to silence", () => {
  expect(roundLoudness(-14.26)).toBe(-14.3);
  expect(roundLoudness(-80)).toBe(-70);
  expect(roundLoudness(9)).toBe(6);
  expect(roundLoudness(-Infinity)).toBe(-70);
  expect(roundLoudness(NaN)).toBe(-70);
});
