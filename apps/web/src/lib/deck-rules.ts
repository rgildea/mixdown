// Rules for the player's deck of audio elements (#159): one element per version the page has played, so switching
// back to a version heard before is instant. Pure, so the browser code in playback-deck.ts stays small.

/** Signed playback URLs last 1 hour (src/lib/r2.ts). Re-sign a little before that (#72). */
export const STALE_MS = 50 * 60 * 1000;
/** A second load error this soon after a refresh means a fresh URL didn't help: stop and say so (#72). */
export const RETRY_GAP_MS = 30_000;
/** The crossfade at a switch: long enough that it can't click, short enough to sound like a hard A/B (#159). */
export const FADE_S = 0.02;
/** A swap holds the deck's lock this long after it starts fading: the fade plus a little, so nothing commits inside it. */
export const SWAP_LOCK_MS = FADE_S * 1000 + 15;
/** Two elements this close in time play "the same moment": closer than a switch can be heard to jump. */
export const IN_SYNC_S = 0.15;
/** Elements kept at once: the one playing and the last one heard (#159). A buffered WAV is big on a phone. */
export const KEEP = 2;

/** Where a switch lands: the same time, but not before 0 or past the end of a shorter version. */
export function clampTime(at: number, duration: number): number {
  const t = Number.isFinite(at) ? Math.max(0, at) : 0;
  return Number.isFinite(duration) && duration >= 0 ? Math.min(t, duration) : t;
}

/** True once a URL signed at `signedAt` is too close to expiring to start or seek on. */
export function isStale(signedAt: number, now: number): boolean {
  return now - signedAt > STALE_MS;
}

/** True when a load error should get a fresh URL, false when the last refresh was too recent to try again. */
export function canRetry(lastRefresh: number, now: number): boolean {
  return now - lastRefresh >= RETRY_GAP_MS;
}

/** The versions heard, most recent first, after `id` starts playing. */
export function pushRecent(recent: readonly string[], id: string): string[] {
  return [id, ...recent.filter((r) => r !== id)];
}

/**
 * Which versions keep their element: the `cap` most recently heard (the one playing first), plus the one being
 * switched to and any still loading (releasing those would throw away a switch in progress).
 */
export function versionsToKeep(recent: readonly string[], target: string, loading: Iterable<string> = [], cap = KEEP): Set<string> {
  return new Set([...recent.slice(0, cap), target, ...loading]);
}

/** True when `b` is close enough to `a` in time that switching between them can't be heard to jump. */
export function inSync(a: number, b: number, tolerance = IN_SYNC_S): boolean {
  return Math.abs(a - b) <= tolerance;
}

/** An element's level `elapsed` seconds into a linear fade from `from` to `to` over `duration` seconds. */
export function fadeLevel(from: number, to: number, elapsed: number, duration: number): number {
  if (!(duration > 0) || elapsed >= duration) return to;
  if (elapsed <= 0) return from;
  return from + (to - from) * (elapsed / duration);
}

/** Escapes text for an HTML attribute value or text node (the server-rendered audio element's URL and label). */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/**
 * What happens when the track on screen ends (#432, spike #609): the next track plays on, unless a comment is being
 * written (mockup B: stop at the end, Play goes on). A single, or the last track, stops.
 */
export function atTrackEnd(hasNext: boolean, holding: boolean): "play-on" | "hold" | "stop" {
  if (!hasNext) return "stop";
  return holding ? "hold" : "play-on";
}
