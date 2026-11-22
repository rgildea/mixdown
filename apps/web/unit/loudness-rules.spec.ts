// Loudness for the waveform (#65, ADR 0010 loudness amendment): the K-weighted meter the upload scanner
// runs, and the bar heights the player draws from what it stored.
import { expect, test } from "@playwright/test";
import { barHeights, dbToGain, formatGainDb, formatLoudnessStats, LoudnessMeter, matchGains, roundLoudness, toPeakDbfs, unmeasuredNote } from "../src/lib/loudness-rules";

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

// Loudness-matched playback (#91, ADR 0010): gains computed at read time from integrated loudness and sample peak.
test.describe("matchGains", () => {
  const v = (n: number, lufs: number | null, peak: number | null) => ({
    id: `v${n}`,
    version_number: n,
    integrated_lufs: lufs,
    sample_peak_dbfs: peak,
  });

  test("a loud master and a dynamic mix: both play at the level the dynamic mix allows under −1 dBFS", () => {
    // Master: −8 LUFS peaking at −0.1. Mix: −16 LUFS peaking at −3. The mix can come up 2 dB (to −1 dBFS), so T = −14.
    const { gains, unmeasured } = matchGains([v(1, -16, -3), v(2, -8, -0.1)]);
    expect(gains).toEqual({ v1: 2, v2: -6 });
    expect(unmeasured).toEqual([]);
  });

  test("the master's own headroom can set the target too", () => {
    // v1 −10 LUFS, peak −4 → can reach −7; v2 −12 LUFS, peak −2 → can reach −11. T = −11.
    expect(matchGains([v(1, -10, -4), v(2, -12, -2)]).gains).toEqual({ v1: -1, v2: 1 });
  });

  test("no version peaks over −1 dBFS after its gain", () => {
    const vs = [v(1, -9.7, -0.3), v(2, -14.2, -1.8), v(3, -11.1, -4.4)];
    const { gains } = matchGains(vs);
    for (const x of vs) expect(x.sample_peak_dbfs! + gains![x.id]).toBeLessThanOrEqual(-1 + 0.05);
    // and they all land on the same loudness
    const levels = vs.map((x) => x.integrated_lufs! + gains![x.id]);
    for (const l of levels) expect(l).toBeCloseTo(levels[0], 1);
  });

  test("a very quiet version lowers the target for every version instead of being boosted past +12 dB", () => {
    // v2 at −40 LUFS with huge headroom (peak −30) would want +29 dB. Capped at +12: T = −28, so v1 comes down 18.
    const { gains } = matchGains([v(1, -10, -1), v(2, -40, -30)]);
    expect(gains).toEqual({ v1: -18, v2: 12 });
    expect(Math.max(...Object.values(gains!))).toBeLessThanOrEqual(12);
  });

  test("identical versions get 0 dB when there's no headroom, and never −0", () => {
    const { gains } = matchGains([v(1, -9, -1), v(2, -9, -1)]);
    expect(gains).toEqual({ v1: 0, v2: 0 });
    expect(Object.is(gains!.v1, -0)).toBe(false);
  });

  test("gains are rounded to 0.1 dB", () => {
    expect(matchGains([v(1, -12.34, -3.21), v(2, -9.87, -0.55)]).gains).toEqual({ v1: 2, v2: -0.4 }); // T = −10.32: +2.02 and −0.45
  });

  test("one version: no matching, nothing unmeasured", () => {
    expect(matchGains([v(1, -10, -1)])).toEqual({ gains: null, unmeasured: [], silent: [] });
    expect(matchGains([])).toEqual({ gains: null, unmeasured: [], silent: [] });
  });

  test("one unmeasured version turns matching off for the whole song and is named", () => {
    expect(matchGains([v(1, null, null), v(2, -9, -1), v(3, -10, -2)])).toEqual({ gains: null, unmeasured: [1], silent: [] });
    // Loudness without a peak can't be stored (CHECK) but counts as unmeasured.
    expect(matchGains([v(3, -9, null), v(1, null, null), v(2, -9, -1)])).toEqual({ gains: null, unmeasured: [1, 3], silent: [] });
  });

  test("a silent version (a peak but no integrated loudness) turns matching off and is named as silent, not unmeasured", () => {
    expect(matchGains([v(2, null, -60), v(1, -9, -1)])).toEqual({ gains: null, unmeasured: [], silent: [2] });
    expect(matchGains([v(3, null, -120), v(1, null, null), v(2, -9, -1)])).toEqual({ gains: null, unmeasured: [1], silent: [3] });
  });

  test("a non-finite number counts as unmeasured", () => {
    expect(matchGains([v(1, Number.NaN, -1), v(2, -9, -1)]).unmeasured).toEqual([1]);
  });

  test("a one-version song with no measurement names it (the studio note shows nothing then: no matching to turn off)", () => {
    expect(matchGains([v(1, null, null)])).toEqual({ gains: null, unmeasured: [1], silent: [] });
  });
});

test("dbToGain", () => {
  expect(dbToGain(0)).toBe(1);
  expect(dbToGain(-6)).toBeCloseTo(0.501, 3);
  expect(dbToGain(12)).toBeCloseTo(3.981, 3);
});

test("formatGainDb uses a real minus, a plus for boosts, and one decimal", () => {
  expect(formatGainDb(-4.2)).toBe("−4.2 dB");
  expect(formatGainDb(1.5)).toBe("+1.5 dB");
  expect(formatGainDb(0)).toBe("0.0 dB");
  expect(formatGainDb(-0.04)).toBe("0.0 dB");
  expect(formatGainDb(12)).toBe("+12.0 dB");
});

test("unmeasuredNote names the versions keeping matching off", () => {
  const note = (unmeasured: number[], silent: number[] = []) => unmeasuredNote({ unmeasured, silent });
  expect(note([])).toBeNull();
  expect(note([1])).toBe("Loudness matching is off for this song: v1 was uploaded before loudness was measured. Upload it again to include it.");
  expect(note([1, 2])).toBe("Loudness matching is off for this song: v1 and v2 were uploaded before loudness was measured. Upload them again to include them.");
  expect(note([1, 2, 4])).toContain("v1, v2 and v4 were");
  // Silent versions: re-uploading won't help, so the note doesn't say to.
  expect(note([], [3])).toBe("Loudness matching is off for this song: v3 is silent or too short to measure.");
  expect(note([], [2, 3])).toContain("v2 and v3 are silent");
  expect(note([1], [3])).toBe(
    "Loudness matching is off for this song: v1 was uploaded before loudness was measured. Upload it again to include it. v3 is silent or too short to measure.",
  );
});
