import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

// Runs the static ffmpeg binary that ships with the app (ADR 0026, #455). Only the audio worker uses it
// (src/lib/audio-worker.ts); this file has no "server-only" import so the unit tests can run it, and node:child_process
// keeps it out of any browser bundle anyway.
//
// ffmpeg is given nothing to choose (ADR 0026, point 8): fixed arguments, our own signed URL as the input, the demuxer
// forced from the version's stored format, and the protocols limited to the storage's own (HTTPS on R2), so an
// uploaded file that is really a playlist can't make ffmpeg fetch other addresses or read local files. The process is
// killed at a time limit.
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

/** HTTPS only, unless storage itself is plain HTTP (the local stack's RustFS, R2_ENDPOINT=http://…). */
export function protocolsFor(storageUrl: string): string {
  return storageUrl.startsWith("http://") ? "http,tcp" : "https,tls,tcp";
}

/** The client preview: AAC-LC in MP4 at 192 kbit/s, first audio stream only, no tags or artwork. */
export const PREVIEW_BITRATE = "192k";

/**
 * ffmpeg's arguments for a preview. ffmpeg writes the MP4 edit list that hides the AAC encoder's start-up samples, so
 * the preview lines up with the original (#159). A source rate AAC can't carry (176.4 or 192 kHz) is resampled to
 * the nearest it can, by ffmpeg's own format negotiation.
 */
export function previewArgs(o: { input: string; output: string; demuxer: string; protocols: string }): string[] {
  return [
    "-hide_banner",
    "-nostdin",
    "-loglevel", "error",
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
    "-f", "mp4",
    "-y", o.output,
  ];
}

export type EncodeResult = { ok: true } | { ok: false; error: string };

/** Runs ffmpeg for a preview, killing it after `timeoutMs`. The error is ffmpeg's own last lines, for the job row. */
export function encodePreview(o: {
  input: string;
  output: string;
  mimeType: string;
  protocols: string;
  timeoutMs: number;
  bin?: string;
}): Promise<EncodeResult> {
  const demuxer = demuxerFor(o.mimeType);
  if (!demuxer) return Promise.resolve({ ok: false, error: `unsupported format ${o.mimeType}` });
  return new Promise((resolve) => {
    let stderr = "";
    let timedOut = false;
    const child = spawn(/*turbopackIgnore: true*/ o.bin ?? ffmpegPath(), previewArgs({ ...o, demuxer }), { stdio: ["ignore", "ignore", "pipe"] });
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
      if (timedOut) resolve({ ok: false, error: `ffmpeg timed out after ${Math.round(o.timeoutMs / 1000)} s` });
      else if (code === 0) resolve({ ok: true });
      else resolve({ ok: false, error: `ffmpeg exited ${code}: ${stderr.trim().slice(-500)}` });
    });
  });
}
