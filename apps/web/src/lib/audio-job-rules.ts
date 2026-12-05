// Rules for the audio worker's jobs (ADR 0026, #455), shared by the worker (audio-worker.ts) and the upload rows.
// Pure: unit-tested in unit/audio-job-rules.spec.ts.

/** One claimed job, as `audio_claim_job` returns it. */
export type AudioClaim = {
  job_id: string;
  claim_id: string;
  kind: "preview";
  version_id: string;
  object_key: string;
  mime_type: string;
  preview_key: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A claim from the database, or null when there was nothing to claim (or it isn't one). */
export function parseClaim(data: unknown): AudioClaim | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const c = data as Record<string, unknown>;
  const ids = [c.job_id, c.claim_id, c.version_id];
  if (!ids.every((id) => typeof id === "string" && UUID.test(id))) return null;
  if (c.kind !== "preview") return null;
  if (typeof c.object_key !== "string" || typeof c.mime_type !== "string" || typeof c.preview_key !== "string") return null;
  if (!c.preview_key.endsWith(".preview.m4a")) return null;
  return c as AudioClaim;
}

/**
 * A run claims jobs one at a time and starts a new one only within its first `startWindowMs`, so the last job still
 * has its whole time limit before the function's own (800 s on the route): 300 s + 480 s < 800 s.
 */
export const RUN_START_WINDOW_MS = 300_000;
/** ffmpeg is killed after this long: far over a 500 MB WAV's 37 s in the gate test, well under the 15-minute lease. */
export const ENCODE_TIMEOUT_MS = 480_000;

export function mayStartJob(runStartedAt: number, now: number, startWindowMs = RUN_START_WINDOW_MS): boolean {
  return now - runStartedAt < startWindowMs;
}

/** A version's preview, as the row shows it while there's none yet (`version_preview_states`). */
export type PreviewState = "making" | "retrying" | "gave_up";

export function isPreviewState(s: unknown): s is PreviewState {
  return s === "making" || s === "retrying" || s === "gave_up";
}

/**
 * How often the page refreshes itself (ms), or null for not at all: every 5 s while a preview is due or being made,
 * every 60 s while one only waits out its retry (on production the cron retries it; the row must then change), and
 * never once none is open. PreviewRefresh also stops REFRESH_FOR_MS after it starts, or after the pace last changed
 * (making ↔ retrying): long enough to see the 16-minute retry through, and off production, where nothing claims a job
 * the upload's own run left (the two-at-once cap), an open tab doesn't refresh forever.
 */
export function refreshEveryMs(states: Iterable<PreviewState>): number | null {
  const all = [...states];
  if (all.includes("making")) return PREVIEW_REFRESH_MS;
  if (all.includes("retrying")) return 60_000;
  return null;
}
export const REFRESH_FOR_MS = 20 * 60_000;

/** The row's words (ADR 0026 point 9; Ryan's rule: no "preview copy" in what the engineer reads). */
export const PREVIEW_TEXT = {
  making: "Making a 192 kbps preview for clients…",
  gaveUp: "No client preview yet",
  retry: "Try again",
  retryFailed: "Couldn't start the preview again. Try again.",
} as const;

/** How often an open page refreshes itself while a preview is being made (ADR 0022). */
export const PREVIEW_REFRESH_MS = 5_000;
