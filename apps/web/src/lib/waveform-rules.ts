// Waveform data rules shared by the browser (scanning at upload) and the server (finishUpload).
// ADR 0010. The database enforces the same bounds with CHECK constraints.
import { LOUDNESS_MAX, LOUDNESS_MIN, PEAK_DBFS_MAX, PEAK_DBFS_MIN, roundLoudness } from "./loudness-rules";

/** Peaks we compute per mix: enough for a ~1,000 px wide waveform at 2x density. */
export const PEAK_COUNT = 2000;
/** The most the server and database accept (headroom for a later resolution bump). */
export const MAX_PEAKS = 4000;
export const MAX_DURATION_MS = 24 * 60 * 60 * 1000;

export type Waveform = {
  durationMs: number;
  peaks: number[];
  /** Per-slice K-weighted loudness in LUFS, same length as `peaks` (#65). Absent for MP3s we couldn't measure. */
  loudness?: number[];
  /** The version's BS.1770 integrated loudness, LUFS (#114). Null: silent (nothing passed the gate). */
  integratedLufs?: number | null;
  /** The version's sample peak, dBFS (#114). */
  samplePeakDbfs?: number;
};

/**
 * Validates untrusted waveform input (Server Action arguments). Returns a clean copy, or null if
 * anything is off: the mix is then stored without a waveform rather than failing the upload.
 * Invalid `loudness` drops only the loudness: the bars then come from the peaks, as before #65. Likewise an
 * invalid integrated loudness or sample peak drops that pair only (the version then shows "Not measured").
 */
export function checkWaveform(input: unknown): Waveform | null {
  if (typeof input !== "object" || input === null) return null;
  const { durationMs, peaks, loudness, integratedLufs, samplePeakDbfs } = input as Record<string, unknown>;
  if (!Number.isSafeInteger(durationMs) || (durationMs as number) < 1 || (durationMs as number) > MAX_DURATION_MS) {
    return null;
  }
  if (!Array.isArray(peaks) || peaks.length < 1 || peaks.length > MAX_PEAKS) return null;
  const clean: number[] = [];
  for (const p of peaks) {
    if (typeof p !== "number" || !(p >= 0 && p <= 1)) return null; // also rejects NaN
    // Same rounding as the scanner. Also maps values too small for Postgres `real` (e.g. 1e-50, which
    // raises "out of range") to 0, so a tampered value can't fail the insert.
    clean.push(Math.round(p * 1000) / 1000);
  }
  const cleanLoudness = checkLoudness(loudness, clean.length);
  const lufs = integratedLufs === null ? null : checkNumber(integratedLufs, LOUDNESS_MIN, LOUDNESS_MAX);
  const peak = checkNumber(samplePeakDbfs, PEAK_DBFS_MIN, PEAK_DBFS_MAX);
  return {
    durationMs: durationMs as number,
    peaks: clean,
    ...(cleanLoudness && { loudness: cleanLoudness }),
    // The integrated value only means something next to a peak: a bare one (or a peak with a bad one) is dropped.
    ...(peak !== undefined && lufs !== undefined && { integratedLufs: lufs, samplePeakDbfs: peak }),
  };
}

/** A number within [min, max], rounded to 0.1 (stored form); undefined if absent or off. */
function checkNumber(v: unknown, min: number, max: number): number | undefined {
  if (typeof v !== "number" || !(v >= min && v <= max)) return undefined; // also rejects NaN
  return Math.round(v * 10) / 10;
}

/** −70…+6 LUFS per slice, exactly one per peak, rounded to 0.1 like the scanner. Null if absent or off. */
function checkLoudness(input: unknown, peakCount: number): number[] | null {
  if (!Array.isArray(input) || input.length !== peakCount) return null;
  const clean: number[] = [];
  for (const l of input) {
    if (typeof l !== "number" || !(l >= LOUDNESS_MIN && l <= LOUDNESS_MAX)) return null; // also rejects NaN
    clean.push(roundLoudness(l));
  }
  return clean;
}

/** 3:05, 1:02:09. */
export function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}
