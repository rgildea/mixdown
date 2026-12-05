import { spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { rm, stat, statfs } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/auth";
import { presignPlayback, statObject } from "@/lib/r2";

// GATE TEST for spike #556 / ADR 0026 (Proposed). THROWAWAY: this branch is never merged.
// Does a static ffmpeg run inside a Vercel function, how fast does it read a big file from R2, and what does it cost
// in time and memory? Open /api/spike/ffmpeg signed in as a studio member: it lists your latest versions with links
// that run one job each and answer with JSON (no file names in it, so it can be pasted into the thread).
//
// Modes: `read` (ffmpeg only reads the file from R2, no encode), `preview` (the #455 job: AAC-LC 192 kbit/s in MP4),
// `stats` (the same plus the loudness and DR filters, the "analysis moves too" job).

export const maxDuration = 800;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const noStore = { "cache-control": "no-store" };
const MODES = ["read", "preview", "stats"] as const;
type Mode = (typeof MODES)[number];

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

function run(bin: string, args: string[], limitMs: number): Promise<{ code: number | null; stderr: string; ms: number; maxLagMs: number }> {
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
    const done = (code: number | null) => {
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

async function environment() {
  const ff = findFfmpeg();
  const version = await run(ff.path, ["-hide_banner", "-version"], 10_000);
  let tmpFreeMb: number | null = null;
  try {
    const s = await statfs(os.tmpdir());
    tmpFreeMb = Math.round((s.bavail * s.bsize) / 1024 / 1024);
  } catch {
    // not every platform has statfs
  }
  return {
    ffmpeg: {
      foundIn: ff.from,
      binaryMb: ff.bytes === null ? null : Math.round(ff.bytes / 1024 / 1024),
      version: version.code === 0 ? "ran" : `did not run (exit ${version.code}): ${version.stderr.slice(-300)}`,
    },
    region: process.env.VERCEL_REGION ?? "local",
    cpus: os.cpus().length,
    cpuModel: os.cpus()[0]?.model ?? null,
    memoryMb: Math.round((process.constrainedMemory() || os.totalmem()) / 1024 / 1024),
    tmpFreeMb,
    node: process.version,
  };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export async function GET(request: NextRequest) {
  await getCurrentUser(); // studio members only; redirects to /login otherwise
  const supabase = await createClient();
  const versionId = request.nextUrl.searchParams.get("version");

  if (!versionId) {
    // The list page: the caller's latest versions (RLS decides which), each with a link per mode.
    const { data, error } = await supabase
      .from("versions")
      .select("id, original_filename, size_bytes, created_at")
      .order("created_at", { ascending: false })
      .limit(12);
    if (error) return Response.json({ error: error.message }, { status: 500, headers: noStore });
    const env = await environment();
    const rows = (data ?? [])
      .map(
        (v) =>
          `<tr><td>${esc(v.original_filename)}</td><td>${(v.size_bytes / 1024 / 1024).toFixed(1)} MB</td><td>` +
          MODES.map((m) => `<a href="?version=${v.id}&mode=${m}">${m}</a>`).join(" · ") +
          `</td></tr>`,
      )
      .join("");
    const html = `<!doctype html><meta charset="utf-8"><title>ffmpeg gate test (#556)</title>
<body style="font:14px/1.5 ui-monospace,monospace;max-width:60rem;margin:2rem auto;padding:0 1rem">
<h1 style="font-size:16px">ffmpeg gate test (spike #556). Throwaway, never merged.</h1>
<p>Each link runs one job on that file and answers with JSON. Run <b>read</b>, <b>preview</b> and <b>stats</b> on a
five-minute file and on the biggest WAV you have (up to 500 MB), then paste the JSON into the thread. A big file can
take a minute or two. The JSON holds no file names.</p>
<pre>${esc(JSON.stringify(env, null, 2))}</pre>
<table cellpadding="6">${rows || "<tr><td>No versions yet: upload one in the app first.</td></tr>"}</table></body>`;
    return new Response(html, { headers: { ...noStore, "content-type": "text/html; charset=utf-8" } });
  }

  if (!UUID.test(versionId)) return Response.json({ error: "Not found." }, { status: 404, headers: noStore });
  const modeParam = request.nextUrl.searchParams.get("mode") ?? "preview";
  const mode: Mode = (MODES as readonly string[]).includes(modeParam) ? (modeParam as Mode) : "preview";

  // The same RLS-checked read the playback route does (ADR 0003). The original, not an AIFF's FLAC copy.
  const { data: version, error } = await supabase
    .from("versions")
    .select("object_key, size_bytes, mime_type, duration_ms")
    .eq("id", versionId)
    .maybeSingle();
  if (error) return Response.json({ error: error.message }, { status: 500, headers: noStore });
  if (!version) return Response.json({ error: "Not found." }, { status: 404, headers: noStore });

  const env = await environment();
  const stored = await statObject(version.object_key);
  if (!stored) return Response.json({ error: "The file is missing in storage.", environment: env }, { status: 410, headers: noStore });

  const url = await presignPlayback(version.object_key);
  const out = path.join(os.tmpdir(), `gate-${crypto.randomUUID()}.m4a`);
  // Local storage (RustFS) is plain http; R2 is https only.
  const protocols = process.env.R2_ENDPOINT ? "http,tcp" : "https,tls,tcp";
  const input = ["-hide_banner", "-nostdin", "-benchmark", "-threads", "1", "-protocol_whitelist", protocols, "-i", url, "-vn", "-map", "0:a:0"];
  const args =
    mode === "read"
      ? [...input, "-c", "copy", "-f", "null", "-"]
      : [
          ...input,
          ...(mode === "stats" ? ["-af", "ebur128=peak=true:framelog=verbose,drmeter"] : []),
          "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-f", "mp4", "-y", out,
        ];

  const result = await run(findFfmpeg().path, args, 700_000);
  let outputMb: number | null = null;
  try {
    outputMb = Number(((await stat(out)).size / 1024 / 1024).toFixed(2));
  } catch {
    // read mode writes nothing; a failed encode may not either
  }
  await rm(out, { force: true });

  // ffmpeg's own accounting: "bench: utime=6.2s stime=0.3s rtime=7.1s" and "bench: maxrss=65432KiB".
  const bench = /utime=([\d.]+)s stime=([\d.]+)s rtime=([\d.]+)s/.exec(result.stderr);
  const rss = /maxrss=(\d+)\s*(?:KiB|kB)/.exec(result.stderr);
  const wallS = result.ms / 1000;
  const sizeMb = stored.size / 1024 / 1024;
  return Response.json(
    {
      mode,
      ok: result.code === 0,
      exitCode: result.code,
      input: {
        mb: Number(sizeMb.toFixed(1)),
        type: version.mime_type,
        minutes: version.duration_ms === null ? null : Number((version.duration_ms / 60000).toFixed(1)),
      },
      wallSeconds: Number(wallS.toFixed(2)),
      mbPerSecond: Number((sizeMb / wallS).toFixed(1)),
      ffmpegCpuSeconds: bench ? Number((Number(bench[1]) + Number(bench[2])).toFixed(2)) : null,
      ffmpegMaxRssMb: rss ? Math.round(Number(rss[1]) / 1024) : null,
      outputMb,
      eventLoopMaxLagMs: Math.round(result.maxLagMs),
      // The signed URL is in ffmpeg's log: never send that back.
      ffmpegLastLines: result.code === 0 ? undefined : result.stderr.split(url).join("<signed url>").split("\n").slice(-12),
      environment: env,
    },
    { headers: noStore },
  );
}
