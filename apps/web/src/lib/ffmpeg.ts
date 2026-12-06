import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

// Runs the static ffmpeg binary that ships with the app (ADR 0026, #455). Only the audio worker uses it
// (src/lib/audio-worker.ts); this file has no "server-only" import so the unit tests can run it, and node:child_process
// keeps it out of any browser bundle anyway.
//
// ffmpeg is given nothing to choose (ADR 0026, point 8): fixed arguments, our own signed URL as the input, the demuxer
// forced from the version's stored format, and the protocols limited to HTTPS (plain HTTP only for the local stack's
// storage), so an uploaded file that is really a playlist can't make ffmpeg fetch other addresses or read local files.
// The process is killed at a time limit.
//
// The binary comes from the `ffmpeg-static` package (5.3.0, pinned): a GPL build we run as a separate program and
// never link. Its JavaScript isn't imported; next.config.ts traces the binary into the functions that run it.

/** The binary: FFMPEG_PATH, else ffmpeg-static's, hoisted to the monorepo root (or in the app's own node_modules). */
export function ffmpegPath(): string {
  const candidates = [
    process.env.FFMPEG_PATH,
    path.join(process.cwd(), "../../node_modules/ffmpeg-static/ffmpeg"),
    path.join(process.cwd(), "node_modules/ffmpeg-static/ffmpeg"),
  ];
  // turbopackIgnore: next.config.ts traces the binary itself; without it the build would trace the whole project.
  for (const p of candidates) if (p && existsSync(/*turbopackIgnore: true*/ p)) return p;
  throw new Error("ffmpeg not found: install ffmpeg-static or set FFMPEG_PATH");
}

/** ffmpeg's demuxer for each stored MIME type (upload-rules.ts's canonical types, and the legacy audio/x-wav). */
const DEMUXERS: Record<string, string> = {
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/aiff": "aiff",
  "audio/flac": "flac",
  "audio/mpeg": "mp3",
  "audio/aac": "aac",
  "audio/mp4": "mov",
};

/** The demuxer to force for a version's stored format, or null for a format we don't accept. */
export function demuxerFor(mimeType: unknown): string | null {
  return typeof mimeType === "string" && Object.hasOwn(DEMUXERS, mimeType) ? DEMUXERS[mimeType] : null;
}

/**
 * HTTPS only when hosted. `localStorage` is true only where R2_ENDPOINT is set (the local stack's RustFS, plain HTTP;
 * r2.ts's storageIsLocal), which hosted environments never set (ADR 0026, point 8). Decided by the environment, not by
 * the URL, so nothing about a URL can widen the list.
 */
export function protocolsFor(localStorage: boolean): string {
  return localStorage ? "http,tcp" : "https,tls,tcp";
}

/** The client preview: AAC-LC in MP4 at 192 kbit/s, first audio stream only, no tags or artwork. */
export const PREVIEW_BITRATE = "192k";

/**
 * A preview is at most 3 hours long (RG, 2026-12-06; ADR 0026, point 8): about 260 MB at 192 kbit/s on the function's
 * 512 MB disk, and about 4 minutes of encoding. ffmpeg is told to stop 10 s past it; a copy longer than the limit
 * means the version is, so the copy is thrown away and the job gives up as too long. Exactly 3 hours gets its preview.
 */
export const PREVIEW_MAX_SECONDS = 3 * 60 * 60;
/** A copy's measured length rounds up to whole AAC frames (1,024 samples: 128 ms at 8 kHz), so allow half a second. */
const LENGTH_SLACK_S = 0.5;

/**
 * ffmpeg's arguments for a preview. ffmpeg writes the MP4 edit list that hides the AAC encoder's start-up samples, so
 * the preview lines up with the original (#159). A source rate AAC can't carry (176.4 or 192 kHz) is resampled to
 * the nearest it can, by ffmpeg's own format negotiation.
 */
export function previewArgs(o: { input: string; output: string; demuxer: string; protocols: string; maxSeconds?: number }): string[] {
  return [
    "-hide_banner",
    "-nostdin",
    "-nostats",
    "-loglevel", "error",
    // key=value progress on stdout: out_time_us says how far the copy got, so a copy cut at the limit is caught.
    "-progress", "pipe:1",
    "-protocol_whitelist", o.protocols,
    // Give up on a read that stalls for 30 s (microseconds), rather than waiting for the time limit.
    "-rw_timeout", "30000000",
    "-f", o.demuxer,
    "-i", o.input,
    "-map", "0:a:0",
    "-map_metadata", "-1",
    "-map_chapters", "-1",
    "-c:a", "aac",
    "-b:a", PREVIEW_BITRATE,
    "-movflags", "+faststart",
    "-t", String((o.maxSeconds ?? PREVIEW_MAX_SECONDS) + 10),
    "-f", "mp4",
    "-y", o.output,
  ];
}

/**
 * A failed encode (ADR 0026, point 8). `tooLong`: the version is over PREVIEW_MAX_SECONDS; it never gets a preview,
 * so the job gives up at once. `retryOnce`: killed at the time limit or the disk filled, which a second encode sharing
 * the instance may have caused: one more try, then the job gives up (failIsFinal in audio-job-rules.ts).
 */
export type EncodeResult = { ok: true } | { ok: false; error: string; retryOnce?: true; tooLong?: true };

/** How far the copy got (seconds), from ffmpeg's last `out_time_us=` progress line, or null. */
export function progressSeconds(progress: string): number | null {
  const all = [...progress.matchAll(/^out_time_us=(\d+)$/gm)];
  return all.length ? Number(all[all.length - 1][1]) / 1e6 : null;
}

/**
 * Runs ffmpeg for a preview, killing it after `timeoutMs`. The error is ffmpeg's own last lines, for the job row.
 * `maxSeconds` is PREVIEW_MAX_SECONDS unless a test scales it down.
 */
export function encodePreview(o: {
  input: string;
  output: string;
  mimeType: string;
  protocols: string;
  timeoutMs: number;
  maxSeconds?: number;
  bin?: string;
}): Promise<EncodeResult> {
  const demuxer = demuxerFor(o.mimeType);
  if (!demuxer) return Promise.resolve({ ok: false, error: `unsupported format ${o.mimeType}` });
  return new Promise((resolve) => {
    let stderr = "";
    let progress = "";
    let timedOut = false;
    const max = o.maxSeconds ?? PREVIEW_MAX_SECONDS;
    const child = spawn(/*turbopackIgnore: true*/ o.bin ?? ffmpegPath(), previewArgs({ ...o, demuxer }), { stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (d: Buffer) => {
      progress = (progress + d.toString()).slice(-4000);
    });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, o.timeoutMs);
    child.stderr.on("data", (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-2000);
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ ok: false, error: `ffmpeg did not start: ${e.message}` });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const reached = progressSeconds(progress);
      if (timedOut) resolve({ ok: false, error: `ffmpeg timed out after ${Math.round(o.timeoutMs / 1000)} s`, retryOnce: true });
      else if (code === 0 && reached !== null && reached > max + LENGTH_SLACK_S)
        resolve({ ok: false, error: `too long: over ${max % 3600 === 0 ? `${max / 3600} hours` : `${max} s`}`, tooLong: true });
      else if (code === 0) resolve({ ok: true });
      else if (/No space left on device/i.test(stderr))
        resolve({ ok: false, error: `disk full: ${stderr.trim().slice(-300)}`, retryOnce: true });
      else resolve({ ok: false, error: `ffmpeg exited ${code}: ${stderr.trim().slice(-500)}` });
    });
  });
}
