// Mastering stats (#190, ADR 0010 "Mastering stats"): short-term max and loudness range from the loudness meter, true
// peak (BS.1770-4 Annex 2), TT DR, PLR and PSR, what the Stats panel says in each case, and the match rule on true peak.
import { expect, test } from "@playwright/test";
import { DrMeter, LoudnessMeter, masteringStats, matchGains, peakRatios, TP_MAX_GAIN, TP_PHASES, TruePeakMeter, type StatsInput } from "../src/lib/loudness-rules";

/** One channel: a sine of amplitude `amp` at `hz`, starting at `phase` radians. */
function tone(rate: number, seconds: number, amp: number, hz = 1000, phase = 0): Float32Array {
  const n = Math.round(rate * seconds);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * hz * i) / rate + phase);
  return out;
}
const db = (amp: number) => Math.round(20 * Math.log10(amp) * 10) / 10;
const join = (...parts: Float32Array[]) => {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

/** Feeds the same mono signal to both stereo channels of a LoudnessMeter, in prime-sized chunks like the scanner. */
function loudness(signal: Float32Array, rate = 48000): LoudnessMeter {
  const m = new LoudnessMeter(rate, 2, signal.length, 100);
  const inter = new Float32Array(signal.length * 2);
  signal.forEach((x, i) => (inter[2 * i] = inter[2 * i + 1] = x));
  for (let f = 0; f < signal.length; f += 7919) m.push(inter.subarray(f * 2, Math.min(signal.length, f + 7919) * 2), f);
  return m;
}

test.describe("short-term max and loudness range (EBU Tech 3341, 3342)", () => {
  test("LUFS-S max of a very long file (over 65,536 short-term windows) doesn't throw", () => {
    // 2 h: 72,000 windows of 100 ms, a quiet tone with a louder last 3 s. A 4 kHz rate keeps it quick (the K-weighting
    // shelf, at ~1.7 kHz, needs a Nyquist above it).
    const rate = 4000;
    const x = tone(rate, 7200, 0.01, 400);
    x.set(tone(rate, 3, 0.5, 400), x.length - 3 * rate);
    const m = new LoudnessMeter(rate, 1, x.length, 100);
    for (let f = 0; f < x.length; f += 65536) m.push(x.subarray(f, f + 65536), f);
    expect(m.shortTermMax()).not.toBeNull();
    expect(m.loudnessRange()).not.toBeNull();
  });

  // A 1 kHz sine at −20 dBFS in both channels is −20 LUFS (BS.1770's own check), so its every 3 s window is too.
  const amp20 = Math.pow(10, -20 / 20);
  const amp30 = Math.pow(10, -30 / 20);

  test("a steady tone: LUFS-S max equals its level and LRA is 0", () => {
    const m = loudness(tone(48000, 10, amp20));
    expect(m.shortTermMax()).toBe(-20);
    expect(m.loudnessRange()).toBe(0);
  });

  test("the loudest 3 s wins: 20 s at −30 then 5 s at −20 reads −20.0", () => {
    expect(loudness(join(tone(48000, 20, amp30), tone(48000, 5, amp20))).shortTermMax()).toBe(-20);
  });

  test("EBU Tech 3342's shape: 20 s at −20 LUFS then 20 s at −30 LUFS has an LRA of 10 LU (±1)", () => {
    const lra = loudness(join(tone(48000, 20, amp20), tone(48000, 20, amp30))).loudnessRange()!;
    expect(lra).toBeGreaterThanOrEqual(9);
    expect(lra).toBeLessThanOrEqual(11);
  });

  test("the relative gate leaves out what's 20 LU under the mean (a −50 LUFS tail doesn't widen the range)", () => {
    const lra = loudness(join(tone(48000, 20, amp20), tone(48000, 20, Math.pow(10, -50 / 20)))).loudnessRange()!;
    // Without the gate the 10th percentile would sit at −50 and LRA near 30.
    expect(lra).toBeLessThan(5);
  });

  test("under 3 s both are null (Too short); exactly 3 s is enough", () => {
    const short = loudness(tone(48000, 2.9, amp20));
    expect(short.shortTermMax()).toBeNull();
    expect(short.loudnessRange()).toBeNull();
    expect(loudness(tone(48000, 3, amp20)).shortTermMax()).toBe(-20);
  });

  test("digital silence: both null", () => {
    const m = loudness(new Float32Array(48000 * 5));
    expect(m.shortTermMax()).toBeNull();
    expect(m.loudnessRange()).toBeNull();
  });
});

/** The Annex filter with no shortcut, over the whole signal plus 11 zeros: the reference the meter must equal. */
function bruteTruePeak(x: Float32Array): number {
  const padded = join(new Float32Array(11), x, new Float32Array(11));
  let best = 0;
  for (let i = 0; i < padded.length; i++) {
    best = Math.max(best, Math.abs(padded[i]));
    if (i < 11) continue;
    for (const h of TP_PHASES) {
      let y = 0;
      for (let k = 0; k < 12; k++) y += h[k] * padded[i - k];
      best = Math.max(best, Math.abs(y));
    }
  }
  return db(best);
}
function truePeak(x: Float32Array, rate = 48000, chunk = x.length): number {
  const m = new TruePeakMeter(rate, 1);
  for (let i = 0; i < x.length; i += chunk) m.push(0, x.subarray(i, i + chunk));
  return m.finish();
}

test.describe("true peak (BS.1770-4 Annex 2)", () => {
  test("the Annex table as published: phases 3 and 2 mirror 0 and 1, DC gain within 3 %, the skip bound its largest Σ|h|", () => {
    // Checked against Rec. ITU-R BS.1770-5 Annex 2 (unchanged from -4). Its phases 1 and 2 pass DC at 0.973: the table's own.
    expect([...TP_PHASES[3]].reverse()).toEqual(TP_PHASES[0]);
    expect([...TP_PHASES[2]].reverse()).toEqual(TP_PHASES[1]);
    for (const h of TP_PHASES) expect(Math.abs(h.reduce((a, c) => a + c, 0) - 1)).toBeLessThan(0.03);
    // About 2: a stretch is skipped only when nothing it reads is within ~6 dB of the true peak found so far.
    expect(TP_MAX_GAIN).toBeCloseTo(2.0228, 4);
  });

  test("a sine at fs/4 whose peaks fall between samples: sample peak −3 dB under it, true peak finds it", () => {
    // Samples land at 45°, 135°…: every sample is ±0.5/√2, the wave's real peak 0.5 (−6.0 dBFS) is halfway between two.
    const x = tone(48000, 1, 0.5, 12000, Math.PI / 4);
    const tp = truePeak(x);
    expect(Math.abs(tp - -6)).toBeLessThanOrEqual(0.3);
    expect(tp).toBeGreaterThan(db(0.5 / Math.SQRT2) + 2.5);
  });

  test("never below the sample peak, and a 1 kHz tone's true peak is its sample peak (±0.1)", () => {
    const x = tone(48000, 1, 0.8);
    expect(truePeak(x)).toBeGreaterThanOrEqual(db(0.8) - 0.1);
    expect(truePeak(x)).toBeLessThanOrEqual(db(0.8) + 0.1);
  });

  test("the skip shortcut is exact: equal to the unskipped filter, however the samples are chunked", () => {
    // Pseudo-random music-like signal: noise at varying levels, a loud early spike, then a later intersample peak
    // whose samples are all below that spike but whose true peak is above it (so a skip there would be wrong).
    let seed = 7;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31) * 2 - 1;
    const x = new Float32Array(48000 * 2);
    for (let i = 0; i < x.length; i++) x[i] = rand() * (0.05 + 0.2 * Math.abs(Math.sin(i / 9000)));
    x[1000] = 0.8;
    x.set(tone(48000, 0.01, 0.85, 12000, Math.PI / 4), 60000);
    const reference = bruteTruePeak(x);
    expect(reference).toBeGreaterThan(db(0.8));
    for (const chunk of [x.length, 4096, 1000, 63, 7, 1]) expect(truePeak(x, 48000, chunk)).toBe(reference);
  });

  test("an intersample peak straddling two chunks (the scanner's 2 MB slices) is found", () => {
    const x = join(new Float32Array(5000), tone(48000, 0.002, 0.5, 12000, Math.PI / 4), new Float32Array(5000));
    const whole = truePeak(x);
    expect(truePeak(x, 48000, 5003)).toBe(whole); // a chunk edge falls inside the burst
    expect(whole).toBe(bruteTruePeak(x));
  });

  test("the end of the file is interpolated too (the filter is run out over zeros)", () => {
    const x = join(new Float32Array(100), tone(48000, 0.0005, 0.5, 12000, Math.PI / 4));
    expect(truePeak(x)).toBe(bruteTruePeak(x));
    expect(truePeak(x)).toBeGreaterThan(db(0.5 / Math.SQRT2) + 1);
  });

  test("from 176.4 kHz up it isn't oversampled: the true peak is the sample peak", () => {
    const x = tone(176400, 0.1, 0.5, 44100, Math.PI / 4);
    expect(truePeak(x, 176400)).toBe(db(0.5 / Math.SQRT2));
  });

  test("silence is −120 dBTP; NaN and Infinity count as silence; float overs are kept, up to +30", () => {
    expect(truePeak(new Float32Array(1000))).toBe(-120);
    expect(truePeak(Float32Array.from([0, Number.NaN, Infinity, -Infinity, 0]))).toBe(-120);
    expect(truePeak(Float32Array.from([0, 2, 0]))).toBeGreaterThanOrEqual(6);
    expect(truePeak(Float32Array.from([0, 1e6, 0]))).toBe(30);
  });

  test("stereo: the louder channel sets it", () => {
    const m = new TruePeakMeter(48000, 2);
    m.push(0, tone(48000, 0.1, 0.1));
    m.push(1, tone(48000, 0.1, 0.5));
    expect(Math.abs(m.finish() - db(0.5))).toBeLessThanOrEqual(0.1);
  });
});

function dr(x: Float32Array, rate = 44100, channels = 2): number | null {
  const m = new DrMeter(rate, channels);
  for (let c = 0; c < channels; c++) for (let i = 0; i < x.length; i += 7919) m.push(c, x.subarray(i, i + 7919));
  return m.finish();
}

test.describe("DR (TT method)", () => {
  test("a full-scale sine reads DR0 (RMS × √2), at any level", () => {
    expect(dr(tone(44100, 12, 1))).toBe(0);
    expect(dr(tone(44100, 12, 0.1))).toBe(0);
  });

  test("a square wave reads about −3 (clipped audio goes below 0)", () => {
    const sq = tone(44100, 12, 1, 100).map((v) => (v >= 0 ? 0.9 : -0.9));
    expect(dr(sq)).toBe(-3);
  });

  test("the second-highest block peak over the loudest 20 % RMS: spikes 12 dB over a steady bed read DR12", () => {
    // Five 3 s blocks of a sine at 0.25 (RMS × √2 = 0.25); blocks 1 and 2 also hold one sample at 1.0.
    const x = tone(44100, 15, 0.25);
    x[44100] = 1;
    x[44100 * 4] = 1;
    expect(dr(x)).toBe(12);
    // Only one spike: the second-highest peak is the bed's, so DR is 0.
    const one = tone(44100, 15, 0.25);
    one[44100] = 1;
    expect(dr(one)).toBe(0);
  });

  test("the partial last block doesn't count", () => {
    const x = join(tone(44100, 6, 0.25), Float32Array.from([1, -1, 1]));
    expect(dr(x)).toBe(0);
  });

  test("under 6 s (fewer than 2 full blocks) or silent: null", () => {
    expect(dr(tone(44100, 5.9, 0.5))).toBeNull();
    expect(dr(tone(44100, 6, 0.5))).toBe(0);
    expect(dr(new Float32Array(44100 * 10))).toBeNull();
  });

  test("the channels' mean: a silent channel is left out", () => {
    const m = new DrMeter(44100, 2);
    const x = tone(44100, 15, 0.25);
    x[44100] = 1;
    x[44100 * 4] = 1;
    m.push(0, x);
    m.push(1, new Float32Array(x.length));
    expect(m.finish()).toBe(12);
  });
});

test("PLR and PSR are worked out in exact 0.1 steps, null without their inputs", () => {
  expect(peakRatios(-0.6, -9.4, -7.2)).toEqual({ plr: 8.8, psr: 6.6 });
  expect(peakRatios(0.7, -6.8, -5.1)).toEqual({ plr: 7.5, psr: 5.8 });
  expect(peakRatios(-3, -14.2, null)).toEqual({ plr: 11.2, psr: null });
  expect(peakRatios(null, -9, -8)).toEqual({ plr: null, psr: null });
});

test.describe("masteringStats: what the panel says (approved mockup's cases)", () => {
  const full: StatsInput = {
    integrated_lufs: -9.4,
    short_term_max_lufs: -7.2,
    loudness_range_lu: 4.8,
    true_peak_dbtp: -0.6,
    sample_peak_dbfs: -1.1,
    dr: 8,
  };
  const values = (v: StatsInput) =>
    Object.fromEntries(masteringStats(v)!.groups.flatMap((g) => g.rows.map((r) => [r.key, r.over ? `${r.value} (Over 0)` : r.value])));

  test("a measured version: eight figures in three groups, each with its unit and a real minus sign", () => {
    const s = masteringStats(full)!;
    expect(s.older).toBe(false);
    expect(s.groups.map((g) => g.title)).toEqual(["Loudness", "Peaks", "Dynamics"]);
    expect(s.groups.flatMap((g) => g.rows.map((r) => `${r.label}${r.measure ? ` ${r.measure}` : ""}: ${r.value}`))).toEqual([
      "Integrated LUFS-I: −9.4 LUFS",
      "Short-term max LUFS-S: −7.2 LUFS",
      "Loudness range LRA: 4.8 LU",
      "True peak: −0.6 dBTP",
      "Sample peak: −1.1 dBFS",
      "Peak to loudness PLR: 8.8 dB",
      "Peak to short-term PSR: 6.6 dB",
      "Dynamic range DR: DR8",
    ]);
  });

  test("Over 0 flags a true peak above 0.0 dBTP, not at it; a sample peak above 0.0 dBFS too", () => {
    expect(values({ ...full, true_peak_dbtp: 0.7, sample_peak_dbfs: -0.1 })["true-peak"]).toBe("+0.7 dBTP (Over 0)".replace("+", ""));
    expect(values({ ...full, true_peak_dbtp: 0, sample_peak_dbfs: -0.1 })["true-peak"]).toBe("0.0 dBTP");
    expect(values({ ...full, true_peak_dbtp: 1.2, sample_peak_dbfs: 0.4 })["sample-peak"]).toBe("0.4 dBFS (Over 0)");
  });

  test("too short: under 3 s for LUFS-S max, LRA and PSR; under 6 s for DR", () => {
    const v = values({ integrated_lufs: -14.2, short_term_max_lufs: null, loudness_range_lu: null, true_peak_dbtp: -3, sample_peak_dbfs: -3.2, dr: null });
    expect(v).toEqual({
      integrated: "−14.2 LUFS",
      "short-term-max": "Too short",
      "loudness-range": "Too short",
      "true-peak": "−3.0 dBTP",
      "sample-peak": "−3.2 dBFS",
      plr: "11.2 dB",
      psr: "Too short",
      dr: "Too short",
    });
  });

  test("a long version whose loudness never passes the −70 LUFS gate (room tone) says Silent, not Too short", () => {
    const quiet = { integrated_lufs: null, short_term_max_lufs: null, loudness_range_lu: null, true_peak_dbtp: -58, sample_peak_dbfs: -60, dr: 22 };
    const v = values({ ...quiet, duration_ms: 180_000 });
    expect(v).toMatchObject({ integrated: "Silent", "short-term-max": "Silent", "loudness-range": "Silent", plr: "Silent", psr: "Silent", dr: "DR22" });
    expect(v["true-peak"]).toBe("−58.0 dBTP");
    // Long enough for LUFS-I but not for the 3 s figures.
    expect(values({ ...quiet, dr: null, duration_ms: 2000 })).toMatchObject({ integrated: "Silent", "short-term-max": "Too short", psr: "Too short", dr: "Too short" });
    // Length unknown: Too short, as before.
    expect(values(quiet).integrated).toBe("Too short");
  });

  test("silence says Silent on every row", () => {
    const v = values({ integrated_lufs: null, short_term_max_lufs: null, loudness_range_lu: null, true_peak_dbtp: -120, sample_peak_dbfs: -120, dr: null });
    expect(new Set(Object.values(v))).toEqual(new Set(["Silent"]));
  });

  test("uploaded before #190: LUFS-I and sample peak stay, the new rows say Not measured, and the note shows", () => {
    const s = masteringStats({ integrated_lufs: -11, sample_peak_dbfs: -1.7, true_peak_dbtp: null, short_term_max_lufs: null, loudness_range_lu: null, dr: null })!;
    expect(s.older).toBe(true);
    const v = Object.fromEntries(s.groups.flatMap((g) => g.rows.map((r) => [r.key, r.value])));
    expect(v).toEqual({
      integrated: "−11.0 LUFS",
      "short-term-max": "Not measured",
      "loudness-range": "Not measured",
      "true-peak": "Not measured",
      "sample-peak": "−1.7 dBFS",
      plr: "Not measured",
      psr: "Not measured",
      dr: "Not measured",
    });
  });

  test("never measured (no sample peak): no rows at all", () => {
    expect(masteringStats({ integrated_lufs: null, sample_peak_dbfs: null, true_peak_dbtp: null, short_term_max_lufs: null, loudness_range_lu: null, dr: null })).toBeNull();
  });

  test("a negative DR keeps its real minus sign", () => {
    expect(values({ ...full, dr: -3 }).dr).toBe("DR−3");
  });
});

test.describe("matchGains on true peak (#190, option A)", () => {
  const v = (n: number, lufs: number, sample: number, tp: number | null) => ({
    id: `v${n}`,
    version_number: n,
    integrated_lufs: lufs,
    sample_peak_dbfs: sample,
    true_peak_dbtp: tp,
  });

  test("the true peak sets the headroom, not the sample peak", () => {
    // Sample peak −3 would leave 2 dB of room; the true peak −1.5 leaves only 0.5.
    const { gains, match } = matchGains([v(1, -11, -3, -1.5), v(2, -9, -0.5, -0.2)]);
    expect(gains).toEqual({ v1: 0.5, v2: -1.5 });
    expect(match!.targetNote).toBe("As loud as v1 can be raised before its true peak passes −1 dBTP.");
    expect(match!.versions.v1.reason).toBe("Raised by all its headroom: its true peak now sits at −1.0 dBTP.");
    expect(match!.standIn).toEqual([]);
  });

  test("a version uploaded before #190 still matches: its sample peak stands in, and it's listed", () => {
    // The approved match-panel frame: v1 (older) −11.0, sample peak −1.7; v2 −9.9 / −0.8 dBTP; v3 −9.4 / −0.6 dBTP.
    const { gains, match } = matchGains([v(1, -11, -1.7, null), v(2, -9.9, -1, -0.8), v(3, -9.4, -1.1, -0.6)]);
    expect(gains).toEqual({ v1: 0.7, v2: -0.4, v3: -0.9 });
    expect(match!.target).toBe(-10.3);
    expect(match!.versions.v1.reason).toBe("Raised by all its headroom: its sample peak now sits at −1.0 dBFS.");
    expect(match!.versions.v3.reason).toBe("Lowered to meet v1, which has only 0.7 dB of headroom.");
    expect(match!.standIn).toEqual([1]);
  });
});
