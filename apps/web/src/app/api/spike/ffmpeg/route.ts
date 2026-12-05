import { spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { rm, stat, statfs } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { NextRequest } from "next/server";
import { deleteSpikeFile, presignPlayback, putSpikeFile } from "@/lib/r2";

// GATE TEST for spike #556 / ADR 0026 (Proposed). THROWAWAY: this branch is never merged.
// Does a static ffmpeg run inside a Vercel function, how fast does it read a big file from R2, and what does a job
// cost in time and memory?
//
// GET /api/spike/ffmpeg            a page with two links
// GET /api/spike/ffmpeg?minutes=5  makes a WAV of that length (24-bit, 48 kHz, stereo noise) with ffmpeg, puts it in
//                                  R2 under spike-556/, then has ffmpeg read it back from R2 three ways, deletes it,
//                                  and answers with JSON.
//
// It touches no database and no one's audio. The only gate is Vercel's Deployment Protection on previews, so it
// refuses to run on production.

export const maxDuration = 800;

const noStore = { "cache-control": "no-store" };
const BYTES_PER_MINUTE = 60 * 48000 * 2 * 3; // 24-bit stereo at 48 kHz: 16.5 MiB a minute
const MAX_MINUTES = 30; // 30 minutes is 494 MiB, just under the 500 MB upload limit

/** Where the binary could be: an override, the monorepo root's node_modules (traced into the function), or PATH. */
function findFfmpeg(): { path: string; from: string; bytes: number | null } {
  const candidates: [string, string][] = [
    [process.env.FFMPEG_PATH ?? "", "FFMPEG_PATH"],
    [path.join(process.cwd(), "../../node_modules/ffmpeg-static/ffmpeg"), "monorepo root node_modules"],
    [path.join(process.cwd(), "node_modules/ffmpeg-static/ffmpeg"), "app node_modules"],
  ];
  for (const [p, from] of candidates) {
    if (p && existsSync(p)) return { path: p, from, bytes: statSync(p).size };
  }
  return { path: "ffmpeg", from: "PATH (not found in node_modules)", bytes: null };
}

type Run = { code: number | null; stderr: string; ms: number; maxLagMs: number };

function run(bin: string, args: string[], limitMs: number): Promise<Run> {
  return new Promise((resolve) => {
    const started = performance.now();
    const child = spawn(bin, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-6000);
    });
    // How long this function's own event loop stalls while ffmpeg runs beside it (a page request on the same
    // instance would wait that long).
    let maxLagMs = 0;
    let last = performance.now();
    const lag = setInterval(() => {
      const now = performance.now();
      maxLagMs = Math.max(maxLagMs, now - last - 50);
      last = now;
    }, 50);
    const killer = setTimeout(() => child.kill("SIGKILL"), limitMs);
    let finished = false;
    const done = (code: number | null) => {
      if (finished) return;
      finished = true;
      clearInterval(lag);
      clearTimeout(killer);
      resolve({ code, stderr, ms: performance.now() - started, maxLagMs });
    };
    child.on("error", (e) => {
      stderr += `\nspawn error: ${e.message}`;
      done(null);
    });
    child.on("close", done);
  });
}

async function tmpFreeMb(): Promise<number | null> {
  try {
    const s = await statfs(os.tmpdir());
    return Math.round((s.bavail * s.bsize) / 1024 / 1024);
  } catch {
    return null; // not every platform has statfs
  }
}

async function environment() {
  const ff = findFfmpeg();
  const version = await run(ff.path, ["-hide_banner", "-version"], 10_000);
  return {
    ffmpeg: {
      foundIn: ff.from,
      binaryMb: ff.bytes === null ? null : Math.round(ff.bytes / 1024 / 1024),
      ran: version.code === 0 ? true : `no (exit ${version.code}): ${version.stderr.slice(-300)}`,
    },
    vercelEnv: process.env.VERCEL_ENV ?? "local",
    region: process.env.VERCEL_REGION ?? "local",
    cpus: os.cpus().length,
    cpuModel: os.cpus()[0]?.model ?? null,
    memoryMb: Math.round((process.constrainedMemory() || os.totalmem()) / 1024 / 1024),
    tmpFreeMb: await tmpFreeMb(),
    node: process.version,
  };
}

const secs = (ms: number) => Number((ms / 1000).toFixed(2));

/** One ffmpeg job reading the object from storage. ffmpeg's own accounting comes from `-benchmark`. */
async function job(bin: string, mode: "read" | "preview" | "stats", url: string, sizeMb: number) {
  const out = path.join(os.tmpdir(), `gate-${crypto.randomUUID()}.m4a`);
  // Local storage (RustFS) is plain http; R2 is https only.
  const protocols = process.env.R2_ENDPOINT ? "http,tcp" : "https,tls,tcp";
  const input = ["-hide_banner", "-nostdin", "-benchmark", "-threads", "1", "-protocol_whitelist", protocols, "-f", "wav", "-i", url, "-vn", "-map", "0:a:0"];
  const args =
    mode === "read"
      ? [...input, "-c", "copy", "-f", "null", "-"]
      : [
          ...input,
          ...(mode === "stats" ? ["-af", "ebur128=peak=true:framelog=verbose,drmeter"] : []),
          "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-f", "mp4", "-y", out,
        ];
  const r = await run(bin, args, 600_000);
  let outputMb: number | null = null;
  try {
    outputMb = Number(((await stat(out)).size / 1024 / 1024).toFixed(2));
  } catch {
    // read mode writes nothing; a failed encode may not either
  }
  await rm(out, { force: true });
  const bench = /utime=([\d.]+)s stime=([\d.]+)s rtime=([\d.]+)s/.exec(r.stderr);
  const rss = /maxrss=(\d+)\s*(?:KiB|kB)/.exec(r.stderr);
  return {
    mode,
    ok: r.code === 0,
    wallSeconds: secs(r.ms),
    mbPerSecond: Number((sizeMb / (r.ms / 1000)).toFixed(1)),
    ffmpegCpuSeconds: bench ? Number((Number(bench[1]) + Number(bench[2])).toFixed(2)) : null,
    ffmpegMaxRssMb: rss ? Math.round(Number(rss[1]) / 1024) : null,
    outputMb,
    eventLoopMaxLagMs: Math.round(r.maxLagMs),
    // The signed URL is in ffmpeg's log: never send that back.
    ffmpegLastLines: r.code === 0 ? undefined : r.stderr.split(url).join("<signed url>").split("\n").slice(-12),
  };
}

export async function GET(request: NextRequest) {
  if (process.env.VERCEL_ENV === "production") return new Response("Not found.", { status: 404, headers: noStore });

  const minutesParam = request.nextUrl.searchParams.get("minutes");
  if (!minutesParam) {
    const env = await environment();
    const html = `<!doctype html><meta charset="utf-8"><title>ffmpeg gate test (#556)</title>
<body style="font:14px/1.6 ui-monospace,monospace;max-width:52rem;margin:2rem auto;padding:0 1rem">
<h1 style="font-size:16px">ffmpeg gate test (spike #556). Throwaway, never merged.</h1>
<p>Each link makes a test WAV, stores it in R2, has ffmpeg read it back three ways, deletes it, and shows JSON.
Nothing of yours is read or changed. Copy each page's JSON into the thread.</p>
<p><a href="?minutes=5">1. A five-minute file (82 MB): about half a minute</a><br>
<a href="?minutes=${MAX_MINUTES}">2. A file at the upload limit (${MAX_MINUTES} minutes, 494 MB): a few minutes</a></p>
<pre>${JSON.stringify(env, null, 2).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)}</pre></body>`;
    return new Response(html, { headers: { ...noStore, "content-type": "text/html; charset=utf-8" } });
  }

  const env = await environment();
  const bin = findFfmpeg().path;
  if (env.ffmpeg.ran !== true) return Response.json({ ok: false, step: "ffmpeg does not run here", environment: env }, { headers: noStore });

  // The WAV is made on the function's disk first, so its length is capped by the free space there.
  let minutes = Math.min(MAX_MINUTES, Math.max(1, Math.round(Number(minutesParam)) || 5));
  const asked = minutes;
  if (env.tmpFreeMb !== null) {
    const fits = Math.floor(((env.tmpFreeMb - 40) * 1024 * 1024) / BYTES_PER_MINUTE);
    minutes = Math.max(1, Math.min(minutes, fits));
  }
  const wav = path.join(os.tmpdir(), `gate-${crypto.randomUUID()}.wav`);
  const key = `spike-556/${crypto.randomUUID()}.wav`;
  const steps: Record<string, unknown> = {};
  let stored = false;
  try {
    const made = await run(
      bin,
      ["-hide_banner", "-nostdin", "-f", "lavfi", "-i", `anoisesrc=r=48000:c=pink:a=0.2:d=${minutes * 60}`, "-ac", "2", "-c:a", "pcm_s24le", "-y", wav],
      300_000,
    );
    if (made.code !== 0) {
      return Response.json({ ok: false, step: "making the WAV", detail: made.stderr.split("\n").slice(-8), environment: env }, { headers: noStore });
    }
    const size = (await stat(wav)).size;
    const sizeMb = size / 1024 / 1024;
    steps.makeWavSeconds = secs(made.ms);

    const t0 = performance.now();
    await putSpikeFile(key, wav, size);
    stored = true;
    const putMs = performance.now() - t0;
    steps.putToR2 = { seconds: secs(putMs), mbPerSecond: Number((sizeMb / (putMs / 1000)).toFixed(1)) };
    await rm(wav, { force: true }); // make room for the encodes' output

    const url = await presignPlayback(key);
    const jobs = [];
    for (const mode of ["read", "preview", "stats"] as const) jobs.push(await job(bin, mode, url, sizeMb));

    return Response.json(
      {
        ok: jobs.every((j) => j.ok),
        input: { minutes, askedMinutes: asked, mb: Number(sizeMb.toFixed(1)), format: "WAV 24-bit 48 kHz stereo (noise)" },
        ...steps,
        jobs,
        environment: env,
      },
      { headers: noStore },
    );
  } catch (e) {
    return Response.json({ ok: false, step: "storage", detail: e instanceof Error ? `${e.name}: ${e.message}` : String(e), ...steps, environment: env }, { headers: noStore });
  } finally {
    await rm(wav, { force: true });
    if (stored) await deleteSpikeFile(key).catch((e) => console.error("gate: couldn't delete", key, e));
  }
}
