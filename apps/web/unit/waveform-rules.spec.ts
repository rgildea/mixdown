// Waveform data rules (ADR 0010), shared by the upload scanner and finishUpload. Bad input means "no
// waveform" (null), never a failed upload.
import { expect, test } from "@playwright/test";
import { checkWaveform, formatDuration, MAX_DURATION_MS, MAX_PEAKS } from "../src/lib/waveform-rules";

test("valid peaks come back rounded to 3 decimals", () => {
  expect(checkWaveform({ durationMs: 185_000, peaks: [0, 0.12345, 0.9996, 1] })).toEqual({
    durationMs: 185_000,
    peaks: [0, 0.123, 1, 1],
  });
});

test("peaks too small for Postgres `real` round to 0 instead of failing the insert", () => {
  expect(checkWaveform({ durationMs: 1000, peaks: [1e-50, 5e-324] })).toEqual({ durationMs: 1000, peaks: [0, 0] });
});

test("a peak outside 0..1, or not a number, drops the whole waveform", () => {
  for (const bad of [-0.001, 1.001, NaN, Infinity, "0.5", null]) {
    expect(checkWaveform({ durationMs: 1000, peaks: [0.5, bad] }), String(bad)).toBeNull();
  }
});

test("the peak count must be 1..MAX_PEAKS", () => {
  expect(checkWaveform({ durationMs: 1000, peaks: [] })).toBeNull();
  expect(checkWaveform({ durationMs: 1000, peaks: Array(MAX_PEAKS).fill(0.5) })).not.toBeNull();
  expect(checkWaveform({ durationMs: 1000, peaks: Array(MAX_PEAKS + 1).fill(0.5) })).toBeNull();
  expect(checkWaveform({ durationMs: 1000, peaks: { length: 1, 0: 0.5 } })).toBeNull();
});

test("the duration must be whole milliseconds, 1 ms to 24 h", () => {
  expect(checkWaveform({ durationMs: 1, peaks: [0] })).not.toBeNull();
  expect(checkWaveform({ durationMs: MAX_DURATION_MS, peaks: [0] })).not.toBeNull();
  for (const durationMs of [0, -1, 1.5, MAX_DURATION_MS + 1, NaN, "1000", undefined]) {
    expect(checkWaveform({ durationMs, peaks: [0] }), String(durationMs)).toBeNull();
  }
});

test("loudness (#65) comes back rounded to 0.1, one value per peak", () => {
  expect(checkWaveform({ durationMs: 1000, peaks: [0.5, 1, 0], loudness: [-14.26, 6, -70] })).toEqual({
    durationMs: 1000,
    peaks: [0.5, 1, 0],
    loudness: [-14.3, 6, -70],
  });
});

test("bad loudness drops only the loudness: the bars fall back to the peaks", () => {
  const peaks = [0.5, 0.5];
  for (const loudness of [[-10], [-10, -10, -10], [-70.1, -10], [-10, 6.1], [-10, NaN], [-10, "-10"], [-10, null], "x", {}]) {
    expect(checkWaveform({ durationMs: 1000, peaks, loudness }), JSON.stringify(loudness)).toEqual({ durationMs: 1000, peaks });
  }
  expect(checkWaveform({ durationMs: 1000, peaks })).toEqual({ durationMs: 1000, peaks });
});

test("integrated loudness and sample peak (#114) come back rounded to 0.1, as a pair", () => {
  const base = { durationMs: 1000, peaks: [0.5] };
  expect(checkWaveform({ ...base, integratedLufs: -9.44, samplePeakDbfs: -0.26 })).toEqual({ ...base, integratedLufs: -9.4, samplePeakDbfs: -0.3 });
  // Silence: the integrated value is null, the peak still counts.
  expect(checkWaveform({ ...base, integratedLufs: null, samplePeakDbfs: -120 })).toEqual({ ...base, integratedLufs: null, samplePeakDbfs: -120 });
  expect(checkWaveform({ ...base, integratedLufs: -70, samplePeakDbfs: 24 })).toEqual({ ...base, integratedLufs: -70, samplePeakDbfs: 24 });
});

test("a bad integrated loudness or sample peak drops the pair, never the waveform", () => {
  const base = { durationMs: 1000, peaks: [0.5] };
  const bad: [unknown, unknown][] = [[-70.1, -1], [6.1, -1], [NaN, -1], ["-9", -1], [-9, -120.1], [-9, 24.1], [-9, NaN], [-9, null], [-9, undefined], [undefined, -1]];
  for (const [integratedLufs, samplePeakDbfs] of bad) {
    expect(checkWaveform({ ...base, integratedLufs, samplePeakDbfs }), `${integratedLufs} / ${samplePeakDbfs}`).toEqual(base);
  }
});

test.describe("mastering stats (#190)", () => {
  const base = { durationMs: 1000, peaks: [0.5], integratedLufs: -9.4, samplePeakDbfs: -1.1 };
  const stats = { shortTermMaxLufs: -7.24, loudnessRangeLu: 4.76, truePeakDbtp: -0.63, dr: 8 };

  test("come back rounded to 0.1 (DR whole), beside the pair", () => {
    expect(checkWaveform({ ...base, ...stats })).toEqual({ ...base, shortTermMaxLufs: -7.2, loudnessRangeLu: 4.8, truePeakDbtp: -0.6, dr: 8 });
  });

  test("null means too short or silent and is kept; the bounds themselves are accepted", () => {
    expect(checkWaveform({ ...base, shortTermMaxLufs: null, loudnessRangeLu: null, truePeakDbtp: -1.1, dr: null })).toEqual({
      ...base,
      shortTermMaxLufs: null,
      loudnessRangeLu: null,
      truePeakDbtp: -1.1,
      dr: null,
    });
    const edges = { shortTermMaxLufs: 6, loudnessRangeLu: 70, truePeakDbtp: 30, dr: 60 };
    expect(checkWaveform({ ...base, ...edges })).toEqual({ ...base, ...edges });
    expect(checkWaveform({ ...base, samplePeakDbfs: -120, integratedLufs: null, shortTermMaxLufs: -70, loudnessRangeLu: 0, truePeakDbtp: -120, dr: -10 })).toEqual({
      ...base,
      samplePeakDbfs: -120,
      integratedLufs: null,
      shortTermMaxLufs: -70,
      loudnessRangeLu: 0,
      truePeakDbtp: -120,
      dr: -10,
    });
  });

  test("each bad figure is dropped alone, never the waveform or the others", () => {
    const bad: [keyof typeof stats, unknown][] = [
      ["shortTermMaxLufs", -70.1],
      ["shortTermMaxLufs", 6.1],
      ["loudnessRangeLu", -0.1],
      ["loudnessRangeLu", 70.1],
      ["truePeakDbtp", 30.1],
      ["truePeakDbtp", -120.1],
      ["truePeakDbtp", null],
      ["dr", 8.5],
      ["dr", -11],
      ["dr", 61],
      ["dr", "8"],
      ["loudnessRangeLu", Number.NaN],
    ];
    for (const [key, value] of bad) {
      const rest: Record<string, number> = { shortTermMaxLufs: -7.2, loudnessRangeLu: 4.8, truePeakDbtp: -0.6, dr: 8 };
      delete rest[key];
      expect(checkWaveform({ ...base, ...stats, [key]: value }), `${key} ${value}`).toEqual({ ...base, ...rest });
    }
  });

  test("a true peak below the sample peak is dropped alone (the database's CHECK would refuse it)", () => {
    expect(checkWaveform({ ...base, ...stats, truePeakDbtp: -1.2 })).toEqual({ ...base, shortTermMaxLufs: -7.2, loudnessRangeLu: 4.8, dr: 8 });
    // Equal after rounding is fine.
    expect(checkWaveform({ ...base, ...stats, truePeakDbtp: -1.14 })).toMatchObject({ truePeakDbtp: -1.1 });
  });

  test("without a valid sample peak, all four are dropped with the pair", () => {
    expect(checkWaveform({ ...base, ...stats, samplePeakDbfs: 99 })).toEqual({ durationMs: 1000, peaks: [0.5] });
    expect(checkWaveform({ ...base, ...stats, integratedLufs: "x" })).toEqual({ durationMs: 1000, peaks: [0.5] });
    expect(checkWaveform({ durationMs: 1000, peaks: [0.5], ...stats })).toEqual({ durationMs: 1000, peaks: [0.5] });
  });
});

test("non-objects are refused", () => {
  for (const input of [null, undefined, [], "waveform"]) expect(checkWaveform(input)).toBeNull();
});

test("formatDuration rounds to the nearest second (unlike formatTimecode, which floors)", () => {
  expect(formatDuration(0)).toBe("0:00");
  expect(formatDuration(184_499)).toBe("3:04");
  expect(formatDuration(184_500)).toBe("3:05");
  expect(formatDuration(3_599_600)).toBe("1:00:00");
  expect(formatDuration(3_729_000)).toBe("1:02:09");
});
