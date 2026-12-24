// Looping a stretch of the mix (#548). The range is the one a drag marks for a comment (#139), with its rules
// (`isRange`, `rangeFromDrag` in comment-rules): at least 1 s long and clamped to the mix.

import { isRange } from "./comment-rules";

/** A stretch of the mix, in ms. */
export type LoopRange = { atMs: number; endMs: number };

/** How far outside its range a seek may land and still count as inside: browsers don't seek to the exact ms. */
export const LOOP_EDGE_MS = 50;

/**
 * Whether a range can be looped on a version: a valid range that ends within its stored duration. A version without
 * one takes no ranges (ADR 0013).
 */
export function fitsVersion(range: LoopRange, durationMs: number | null): boolean {
  return durationMs !== null && isRange(range.atMs, range.endMs) && range.endMs <= durationMs;
}

/** Whether the playhead is outside a range: a seek to there turns Loop off, and turning Loop on there jumps to the start. */
export function outsideRange(range: LoopRange, timeMs: number): boolean {
  return timeMs < range.atMs - LOOP_EDGE_MS || timeMs > range.endMs + LOOP_EDGE_MS;
}

/**
 * Whether playback has reached the end of the loop. A range that runs to the end of the mix wraps just before it
 * (`mediaMs` is the playing audio's own length), or the audio would end and play on into the next track.
 */
export function atLoopEnd(range: LoopRange, timeMs: number, mediaMs: number): boolean {
  const last = Number.isFinite(mediaMs) ? mediaMs - LOOP_EDGE_MS : Infinity;
  return timeMs >= Math.min(range.endMs, last);
}
