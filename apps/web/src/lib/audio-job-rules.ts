// Rules for the audio worker's jobs (ADR 0026, #455), shared by the worker (audio-worker.ts) and the upload rows.
// Pure: unit-tested in unit/audio-worker.spec.ts.

import { pickSiteUrl, type SiteUrlEnv } from "./site-url-rules";

/** One claimed job, as `audio_claim_job` returns it. */
export type AudioClaim = {
  job_id: string;
  claim_id: string;
  kind: "preview";
  version_id: string;
  object_key: string;
  mime_type: string;
  preview_key: string;
  /** This attempt's number, from 1. */
  attempt: number;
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
  if (typeof c.attempt !== "number" || !Number.isInteger(c.attempt) || c.attempt < 1) return null;
  return c as AudioClaim;
}

/** A ledger row the worker claimed (ADR 0027, point 4): delete its object or folder, or check an abandoned upload. */
export type StorageClaim = { object_key: string; reason: "upload" | "delete"; claim_id: string };

/** `audio_claim_storage`'s answer: the well-formed rows (anything else is left for its lease to expire), or none. */
export function parseStorageClaims(data: unknown): StorageClaim[] {
  if (!Array.isArray(data)) return [];
  return data.filter(
    (c): c is StorageClaim =>
      !!c && typeof c === "object" &&
      typeof (c as StorageClaim).object_key === "string" &&
      ((c as StorageClaim).reason === "upload" || (c as StorageClaim).reason === "delete") &&
      typeof (c as StorageClaim).claim_id === "string" && UUID.test((c as StorageClaim).claim_id),
  );
}

/**
 * A run claims jobs one at a time and starts a new one only within its first `startWindowMs`, so the last job still
 * has its whole time limit, and 140 s to hash and store the copy, before the route's own 800 s: 180 + 480 + 140 = 800
 * (ADR 0026, points 6 and 8).
 */
export const RUN_START_WINDOW_MS = 180_000;
/**
 * ffmpeg is killed after this long (ADR 0026, point 8), and the job gives up at once (a retry would take as long):
 * far over a 500 MB WAV's 37 s in the gate test and the 3-hour limit's ~4 minutes, under the 15-minute lease.
 */
export const ENCODE_TIMEOUT_MS = 480_000;

export function mayStartJob(runStartedAt: number, now: number, startWindowMs = RUN_START_WINDOW_MS): boolean {
  return now - runStartedAt < startWindowMs;
}

/**
 * A version's preview, as the row shows it while there's none yet (`version_preview_states`). too_long: the version is
 * over the 3-hour preview limit, so it never gets one (no retry).
 */
export type PreviewState = "making" | "retrying" | "gave_up" | "too_long";

export function isPreviewState(s: unknown): s is PreviewState {
  return s === "making" || s === "retrying" || s === "gave_up" || s === "too_long";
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
  tooLong: "No client preview: longer than 3 hours",
  retry: "Try again",
  retryFailed: "Couldn't start the preview again. Try again.",
} as const;

/** How often an open page refreshes itself while a preview is being made (ADR 0022). */
export const PREVIEW_REFRESH_MS = 5_000;

export type WorkerPokeEnv = SiteUrlEnv & { AUDIO_WORKER_KEY?: string; VERCEL_AUTOMATION_BYPASS_SECRET?: string };

/**
 * The request that starts the worker route for an upload or a Try again (ADR 0026, point 6), or null without a key.
 * Built from the environment alone: the address is pickSiteUrl's (production's domain, VERCEL_URL on a preview,
 * localhost in development), never one taken from a request (Origin, Host, forwarded headers), because a Server
 * Action's caller chooses those and the key would go to them. On a preview, VERCEL_AUTOMATION_BYPASS_SECRET (set by
 * Vercel once Protection Bypass for Automation is on) gets the request past Deployment Protection.
 */
export function workerPoke(
  env: WorkerPokeEnv,
  from: "upload" | "retry" | "delete",
): { url: string; headers: Record<string, string> } | null {
  if (!env.AUDIO_WORKER_KEY) return null;
  const headers: Record<string, string> = { "x-audio-worker-key": env.AUDIO_WORKER_KEY, "x-audio-worker-from": from };
  if (env.VERCEL_AUTOMATION_BYPASS_SECRET) headers["x-vercel-protection-bypass"] = env.VERCEL_AUTOMATION_BYPASS_SECRET;
  return { url: `${pickSiteUrl(env)}/api/audio/work`, headers };
}

/**
 * Does this failure end the job at once (audio_fail_job's p_final)? ADR 0026, point 8: a version over the 3-hour limit
 * always; ffmpeg's time limit or a full disk on the second attempt or later (the first may have shared the instance's
 * CPU and 512 MB disk with another encode); anything else never (it backs off, up to 5 attempts).
 */
export function failIsFinal(f: { retryOnce?: boolean; tooLong?: boolean }, attempt: number): boolean {
  if (f.tooLong) return true;
  return f.retryOnce === true && attempt >= 2;
}
