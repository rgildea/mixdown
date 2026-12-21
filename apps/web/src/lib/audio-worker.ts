import "server-only";
import * as Sentry from "@sentry/nextjs";
import { createHash, timingSafeEqual } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createClient as createSupabase } from "@supabase/supabase-js";
import { env } from "@/lib/env";
import { deleteStored, presignPlayback, putPreviewObject, statObject, storageIsLocal } from "@/lib/r2";
import { encodePreview, protocolsFor } from "@/lib/ffmpeg";
import { ENCODE_TIMEOUT_MS, failIsFinal, mayStartJob, parseClaim, parseStorageClaims, type AudioClaim } from "@/lib/audio-job-rules";
import type { Database } from "@/lib/database.types";

// The audio worker (ADR 0026, #455): makes each version's client preview on the server. Postgres holds the queue
// (private.audio_jobs) and decides what may be written; the worker functions do nothing without AUDIO_WORKER_KEY,
// which only this module and audio-worker-poke.ts (which sends it to the route) read. It runs only in POST /api/audio/work (800 s, ffmpeg traced in), started two ways
// (ADR 0026, point 6): finishUpload and Try again poke that route in after() (audio-worker-poke.ts), and pg_cron pokes it
// every minute on production (retries, and jobs whose run died).
//
// A job: sign a GET for the original → ffmpeg reads it from storage and writes the preview to /tmp → hash it → PUT it
// with storage checking the SHA-256 and If-None-Match: * → audio_finish_preview. Any failure → audio_fail_job with
// the error, and the database schedules the retry (2, 4, 8, 16 minutes; gives up after 5 attempts, or at once for a
// failure a retry can't fix: ffmpeg's time limit, a full disk, or a version over the 3-hour preview limit).
//
// It also clears the storage ledger (ADR 0027, point 4), before any encode: deletes what a delete left (an object, or a
// track's or project's folder), and checks uploads signed 2 hours ago and never finished (deleting any object that
// landed; the database keeps the row counted for a second pass a day later). Each row: delete, then audio_storage_gone.
// A failure leaves the row's 5-minute lease to expire, and the next run tries again.
//
// Each catch that records a failure reports the thrown error to Sentry, with its stack (ADR 0031, #735), and logs it as
// a warning: the server's console integration sends every console.error to Sentry too, and one failure is one report.
// A job that failed without throwing (ffmpeg's own error) is logged with console.error, which reports it.

function workerKey(): string | undefined {
  return process.env.AUDIO_WORKER_KEY || undefined;
}

/** Does the request's key match AUDIO_WORKER_KEY? Compared as SHA-256 digests in constant time. */
export function audioKeyMatches(given: string | null): boolean {
  const expected = workerKey();
  if (!given || !expected) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

function db() {
  // No session: the worker functions are callable by anon, and the key is the gate. Never the service-role key.
  return createSupabase<Database>(env.supabaseUrl(), env.supabaseAnonKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash("sha256");
    createReadStream(file)
      .on("data", (d) => h.update(d))
      .on("end", () => resolve(h.digest("hex")))
      .on("error", reject);
  });
}

/** A job's outcome: error null when saved; final/tooLong as encodePreview says (ADR 0026, point 8). */
type JobResult = { error: string | null; inputBytes: number | null; final?: boolean; tooLong?: boolean };

const httpStatus = (e: unknown) => (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;

/** Makes one preview. Returns the error for the job row, or null when it's saved. */
async function runPreview(
  client: ReturnType<typeof db>,
  key: string,
  job: AudioClaim,
): Promise<JobResult> {
  const original = await statObject(job.object_key);
  if (!original) return { error: "the original is not in storage", inputBytes: null };
  const dir = await mkdtemp(path.join(os.tmpdir(), "mixdown-preview-"));
  const out = path.join(dir, "preview.m4a");
  try {
    const url = await presignPlayback(job.object_key);
    const encoded = await encodePreview({
      input: url,
      output: out,
      mimeType: job.mime_type,
      protocols: protocolsFor(storageIsLocal()),
      timeoutMs: ENCODE_TIMEOUT_MS,
    });
    if (!encoded.ok) {
      return { error: encoded.error, inputBytes: original.size, final: failIsFinal(encoded, job.attempt), tooLong: encoded.tooLong };
    }
    const size = (await stat(out)).size;
    if (size === 0) return { error: "ffmpeg wrote an empty file", inputBytes: original.size };
    const sha256 = await sha256File(out);
    try {
      await putPreviewObject(job.preview_key, out, size, sha256);
    } catch (e) {
      // 412: an earlier run stored a preview at this key and died before saving it. Storage's copy is what the row
      // must describe, so save that one (its size and storage's own SHA-256).
      if (httpStatus(e) !== 412) throw e;
      const stored = await statObject(job.preview_key);
      if (!stored?.sha256) return { error: "a preview is already in storage without a checksum", inputBytes: original.size };
      return finish(client, key, job, stored.size, stored.sha256, original.size);
    }
    return finish(client, key, job, size, sha256, original.size);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function finish(
  client: ReturnType<typeof db>,
  key: string,
  job: AudioClaim,
  size: number,
  sha256: string,
  inputBytes: number,
): Promise<JobResult> {
  const { data, error } = await client.rpc("audio_finish_preview", {
    p_key: key,
    p_claim_id: job.claim_id,
    p_job_id: job.job_id,
    p_size: size,
    p_sha256: sha256,
    p_input_bytes: inputBytes,
  });
  if (error) return { error: `finish failed: ${error.code} ${error.message}`, inputBytes };
  if (data === "gone") {
    // The version was deleted while this run worked (its job went with it). Its delete may have run before the PUT
    // landed, so delete what was just stored: a deleted mix must not stay in storage as a preview.
    await deleteStored(job.preview_key);
    console.warn("audio worker: version deleted mid-job; preview removed", { job: job.job_id });
  } else if (data !== "saved") {
    // lost: the lease ran out while this run worked. The object stays; the next run adopts it (If-None-Match → 412).
    console.warn("audio worker: finish refused", { job: job.job_id, answer: data });
  }
  return { error: null, inputBytes };
}

/** How many ledger rows one claim hands out, and deletes run at once. */
const STORAGE_BATCH = 25;
const STORAGE_PARALLEL = 5;
/** Batches per run: a backlog of deletes must not hold up a new upload's preview; the rest wait for the next poke. */
const STORAGE_MAX_BATCHES = 2;

/** Clears due ledger rows, at most STORAGE_MAX_BATCHES batches per run. Returns how many were cleared and how many failed. */
async function runStorage(client: ReturnType<typeof db>, key: string, startedAt: number): Promise<{ cleared: number; failed: number }> {
  let cleared = 0, failed = 0;
  for (let batch = 0; batch < STORAGE_MAX_BATCHES && mayStartJob(startedAt, Date.now()); batch++) {
    const { data, error } = await client.rpc("audio_claim_storage", { p_key: key, p_limit: STORAGE_BATCH });
    if (error) {
      console.error("audio worker: storage claim failed:", error.code, error.message);
      break;
    }
    const rows = parseStorageClaims(data);
    if (rows.length === 0) break;
    for (let i = 0; i < rows.length; i += STORAGE_PARALLEL) {
      await Promise.all(
        rows.slice(i, i + STORAGE_PARALLEL).map(async (row) => {
          try {
            await deleteStored(row.object_key);
            const { error: goneError } = await client.rpc("audio_storage_gone", {
              p_key: key,
              p_object_key: row.object_key,
              p_claim_id: row.claim_id,
            });
            if (goneError) throw new Error(`${goneError.code} ${goneError.message}`);
            cleared++;
          } catch (e) {
            failed++;
            Sentry.captureException(e);
            console.warn("audio worker: storage delete failed", { key: row.object_key, error: e instanceof Error ? e.message : e });
          }
        }),
      );
    }
    if (rows.length < STORAGE_BATCH) break;
  }
  return { cleared, failed };
}

/**
 * Clears the storage ledger, then claims due jobs one at a time and runs them, starting new ones only within the first 180 s. Never throws:
 * it runs after a response was sent. Returns what it did, for the log.
 */
export async function runAudioWork(): Promise<{ done: number; failed: number; cleared: number; clearFailed: number }> {
  const key = workerKey();
  if (!key) {
    console.error("audio worker: AUDIO_WORKER_KEY is not set");
    return { done: 0, failed: 0, cleared: 0, clearFailed: 0 };
  }
  const client = db();
  const startedAt = Date.now();
  const storage = await runStorage(client, key, startedAt);
  let done = 0, failed = 0;
  while (mayStartJob(startedAt, Date.now())) {
    const { data, error } = await client.rpc("audio_claim_job", { p_key: key });
    if (error) {
      console.error("audio worker: claim failed:", error.code, error.message);
      break;
    }
    const job = parseClaim(data);
    if (!job) break;
    let result: JobResult;
    let thrown = false;
    try {
      result = await runPreview(client, key, job);
    } catch (e) {
      Sentry.captureException(e);
      thrown = true;
      result = { error: e instanceof Error ? e.message : String(e), inputBytes: null };
    }
    if (result.error === null) {
      done++;
      continue;
    }
    failed++;
    (thrown ? console.warn : console.error)("audio worker: job failed", { job: job.job_id, error: result.error });
    const { error: failError } = await client.rpc("audio_fail_job", {
      p_key: key,
      p_claim_id: job.claim_id,
      p_job_id: job.job_id,
      p_error: result.error,
      p_final: result.final === true,
      p_too_long: result.tooLong === true,
    });
    if (failError) console.error("audio worker: fail_job failed:", failError.code, failError.message);
  }
  return { done, failed, cleared: storage.cleared, clearFailed: storage.failed };
}

/** runAudioWork for after(): logs what it did, swallows everything. */
export async function runAudioWorkLogged(from: string): Promise<void> {
  try {
    const r = await runAudioWork();
    if (r.done || r.failed || r.cleared || r.clearFailed) console.log(`audio worker (${from}):`, r);
  } catch (e) {
    Sentry.captureException(e);
    console.warn(`audio worker (${from}):`, e);
  }
}
