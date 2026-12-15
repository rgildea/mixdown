// Rules for gapless joins between a project's tracks (#658, ADR 0029): which tracks are decoded, how long a decoded
// copy is, and where the streaming element's audio sits in its decoded copy (the hand-over). Pure, so the browser code
// in decoded-media.ts and gapless.ts stays small and every edge case has a unit test.

/** A track longer than this isn't decoded (ADR 0029 point 4): its joins fall back to play-on, with a short gap. */
export const MAX_DECODE_MS = 20 * 60 * 1000;

/**
 * A decoded copy longer than the stored length by more than this has encoder padding the browser left in (iOS keeps an
 * M4A's end padding, 14 ms at 44.1 kHz, spike #609): it's cut to the stored length. Within it, the copy is the file as
 * the browser decoded it (WAV, FLAC and MP3 with a LAME header decode exactly), so a stored length rounded to the
 * millisecond never cuts real audio.
 */
export const PADDING_TOLERANCE_MS = 2;

/** The hand-over's cross-fade, element to decoded copy: as short as a version switch's (#159). */
export const HANDOVER_FADE_S = 0.02;

/** Samples of the element's latest audio matched against the copy (about 43 ms at 48 kHz). */
export const MATCH_WINDOW = 2048;

/** How far either side of the clock's guess the match looks, in samples (about 50 ms at 48 kHz). */
export const MATCH_SPAN = 2400;

/** The least normalised correlation that counts as a match: the same audio, through two resamplers, scores near 1. */
export const MATCH_MIN_SCORE = 0.9;

/** Below this RMS the element is playing silence: where the hand-over lands can't be heard, so the clock's guess is used. */
export const SILENT_RMS = 1e-4;

/** True when a track of `durationMs` is decoded for gapless joins (ADR 0029 point 4); an unknown length isn't. */
export function canDecode(durationMs: number | null): boolean {
  return durationMs !== null && durationMs > 0 && durationMs <= MAX_DECODE_MS;
}

/**
 * True when `bytes` (a file's first bytes) start a raw AAC stream (ADTS), after any ID3v2 tag: its padding can't be
 * trimmed (it says nowhere how much there is), so it isn't decoded and joins with a short gap (ADR 0029 point 4). An MP3
 * frame has the same sync but a non-zero layer.
 */
export function isRawAac(bytes: Uint8Array): boolean {
  let i = 0;
  // ID3v2: "ID3", version (2), flags (1), size as four 7-bit bytes, then 10 more for a footer if flagged.
  if (bytes.length >= 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    const size = ((bytes[6] & 0x7f) << 21) | ((bytes[7] & 0x7f) << 14) | ((bytes[8] & 0x7f) << 7) | (bytes[9] & 0x7f);
    i = 10 + size + (bytes[5] & 0x10 ? 10 : 0);
  }
  if (bytes.length < i + 2) return false;
  // 12 bits of sync, then the MPEG id bit, then a layer of 00.
  return bytes[i] === 0xff && (bytes[i + 1] & 0xf6) === 0xf0;
}

/**
 * How many of a decoded copy's `frames` (at `sampleRate`) to keep: the stored length when the copy runs past it by more
 * than PADDING_TOLERANCE_MS (encoder padding left in), else all of them (ADR 0029 point 3). Never more than decoded.
 */
export function keptFrames(frames: number, sampleRate: number, durationMs: number | null): number {
  if (durationMs === null || !(durationMs > 0)) return frames;
  const stored = Math.round((durationMs * sampleRate) / 1000);
  const tolerance = (PADDING_TOLERANCE_MS * sampleRate) / 1000;
  return frames - stored > tolerance ? stored : frames;
}

/** The copy's frame the clock says matches the element's latest sample: its time, moved on by how long ago that was. */
export function guessFrame(elementTime: number, contextTime: number, lastFrame: number, sampleRate: number): number {
  return Math.round((elementTime + (lastFrame / sampleRate - contextTime)) * sampleRate);
}

export type Alignment =
  /** `at`: the copy's frame that matches the window's last sample. */
  | { ok: true; at: number; score: number }
  | { ok: false; score: number };

/**
 * Where the element's latest audio (`window`, oldest first) sits in the decoded copy (`copy`, the same channel), looked for
 * within `span` frames of `guess` (spike #609's hand-over: an element's clock is only good to ~10 ms). Nearest the guess
 * first, so of equal matches (a repeating sound) the closest wins: a period off is inaudible at the splice. A silent
 * window lands on the guess. Not a match below MATCH_MIN_SCORE (the element was mid-seek, or isn't playing this copy):
 * the caller tries again later, or doesn't hand over.
 */
export function alignCopy(window: Float32Array, copy: Float32Array, guess: number, span = MATCH_SPAN): Alignment {
  const w = window.length;
  let energy = 0;
  for (let k = 0; k < w; k++) energy += window[k] * window[k];
  if (Math.sqrt(energy / Math.max(1, w)) < SILENT_RMS) {
    return guess - w + 1 >= 0 && guess < copy.length ? { ok: true, at: guess, score: 1 } : { ok: false, score: 0 };
  }
  let best = -Infinity;
  let at = -1;
  for (let d = 0; d <= 2 * span; d++) {
    const p = guess + (d % 2 ? (d + 1) / 2 : -d / 2);
    const start = p - w + 1;
    if (start < 0 || p >= copy.length) continue;
    let dot = 0;
    let norm = 0;
    for (let k = 0; k < w; k++) {
      const v = copy[start + k];
      dot += window[k] * v;
      norm += v * v;
    }
    const score = norm > 0 ? dot / Math.sqrt(norm * energy) : 0;
    if (score > best + 1e-6) {
      best = score;
      at = p;
    }
  }
  if (at < 0) return { ok: false, score: 0 };
  return best >= MATCH_MIN_SCORE ? { ok: true, at, score: best } : { ok: false, score: best };
}
