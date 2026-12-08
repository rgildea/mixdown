import { expect, test } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { demuxerFor, encodePreview, ffmpegPath, PREVIEW_MAX_SECONDS, previewArgs, progressSeconds, protocolsFor } from "../src/lib/ffmpeg";
import { ENCODE_TIMEOUT_MS, failIsFinal, isPreviewState, mayStartJob, workerPoke, parseClaim, parseStorageClaims, PREVIEW_TEXT, RUN_START_WINDOW_MS, refreshEveryMs } from "../src/lib/audio-job-rules";

// The audio worker's rules and its ffmpeg (ADR 0026, #455). The encode tests run the real static binary against a
// local HTTP server standing in for storage.

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const claim = {
  job_id: id(1),
  claim_id: id(2),
  kind: "preview",
  version_id: id(3),
  object_key: "ws/track/v1-x.wav",
  mime_type: "audio/wav",
  preview_key: "ws/track/v1-x.preview.m4a",
  attempt: 1,
};

test.describe("parseClaim", () => {
  test("reads a claim", () => {
    expect(parseClaim(claim)).toEqual(claim);
  });
  test("nothing to claim is null", () => {
    expect(parseClaim(null)).toBeNull();
    expect(parseClaim([])).toBeNull();
    expect(parseClaim("x")).toBeNull();
  });
  test("refuses a claim with a bad id, kind or key", () => {
    expect(parseClaim({ ...claim, job_id: "1" })).toBeNull();
    expect(parseClaim({ ...claim, claim_id: undefined })).toBeNull();
    expect(parseClaim({ ...claim, kind: "playback" })).toBeNull();
    expect(parseClaim({ ...claim, preview_key: "ws/track/v1-x.wav" })).toBeNull();
    expect(parseClaim({ ...claim, mime_type: 5 })).toBeNull();
    expect(parseClaim({ ...claim, attempt: 0 })).toBeNull();
    expect(parseClaim({ ...claim, attempt: "1" })).toBeNull();
  });
});

test("a run starts jobs only within its first 180 s, so the last one has its 480 s and 140 s to store inside the route's 800 s", () => {
  expect(RUN_START_WINDOW_MS + ENCODE_TIMEOUT_MS + 140_000).toBeLessThanOrEqual(800_000);
  expect(mayStartJob(0, 0)).toBe(true);
  expect(mayStartJob(0, RUN_START_WINDOW_MS - 1)).toBe(true);
  expect(mayStartJob(0, RUN_START_WINDOW_MS)).toBe(false);
});

test("which failures end a job at once: too long always, a time limit or full disk on its second attempt", () => {
  expect(failIsFinal({ tooLong: true }, 1)).toBe(true);
  expect(failIsFinal({ retryOnce: true }, 1)).toBe(false);
  expect(failIsFinal({ retryOnce: true }, 2)).toBe(true);
  expect(failIsFinal({ retryOnce: true }, 4)).toBe(true);
  expect(failIsFinal({}, 4)).toBe(false);
});

test("the page refreshes every 5 s while a preview is due or being made, every 60 s while one waits to retry, else never", () => {
  expect(refreshEveryMs(["making"])).toBe(5_000);
  expect(refreshEveryMs(["retrying", "making"])).toBe(5_000);
  expect(refreshEveryMs(["retrying", "gave_up"])).toBe(60_000);
  expect(refreshEveryMs(["gave_up"])).toBeNull();
  expect(refreshEveryMs([])).toBeNull();
});

test("preview states and the row's words", () => {
  expect(isPreviewState("making")).toBe(true);
  expect(isPreviewState("gave_up")).toBe(true);
  expect(isPreviewState("retrying")).toBe(true);
  expect(isPreviewState("too_long")).toBe(true);
  expect(isPreviewState("done")).toBe(false);
  expect(Object.values(PREVIEW_TEXT).join(" ")).not.toMatch(/preview copy/i);
});

test.describe("the poke that starts the worker route (ADR 0026, point 6)", () => {
  const key = { AUDIO_WORKER_KEY: "k" };
  test("goes to production's own domain on production", () => {
    expect(
      workerPoke({ ...key, VERCEL_ENV: "production", NEXT_PUBLIC_SITE_URL: "https://mixdown.example", VERCEL_URL: "x-abc.vercel.app", NODE_ENV: "production" }, "upload"),
    ).toEqual({ url: "https://mixdown.example/api/audio/work", headers: { "x-audio-worker-key": "k", "x-audio-worker-from": "upload" } });
  });
  test("to the deployment's own address on a preview, past Deployment Protection with the bypass secret", () => {
    expect(
      workerPoke(
        { ...key, VERCEL_ENV: "preview", NEXT_PUBLIC_SITE_URL: "https://mixdown.example", VERCEL_URL: "x-abc.vercel.app", VERCEL_AUTOMATION_BYPASS_SECRET: "b", NODE_ENV: "production" },
        "retry",
      ),
    ).toEqual({
      url: "https://x-abc.vercel.app/api/audio/work",
      headers: { "x-audio-worker-key": "k", "x-audio-worker-from": "retry", "x-vercel-protection-bypass": "b" },
    });
  });
  test("to localhost in development, and nowhere without a key", () => {
    expect(workerPoke({ ...key, NEXT_PUBLIC_SITE_URL: "http://localhost:3000", NODE_ENV: "development" }, "upload")?.url).toBe(
      "http://localhost:3000/api/audio/work",
    );
    expect(workerPoke({ NODE_ENV: "development" }, "upload")).toBeNull();
  });
  test("the key never goes to an address taken from the request", () => {
    // workerPoke takes no request at all; and the code that sends it reads no request header.
    for (const file of ["src/lib/audio-worker-poke.ts", "src/lib/audio-job-rules.ts"]) {
      const src = readFileSync(path.join(__dirname, "..", file), "utf8");
      expect(src, file).not.toMatch(/from "next\/headers"|headers\(\)\.get|x-forwarded|\.get\("(origin|host)"\)/i);
    }
  });
});

test.describe("ffmpeg's arguments", () => {
  test("the demuxer is forced from every stored format, and nothing else is accepted", () => {
    expect(demuxerFor("audio/wav")).toBe("wav");
    expect(demuxerFor("audio/x-wav")).toBe("wav");
    expect(demuxerFor("audio/aiff")).toBe("aiff");
    expect(demuxerFor("audio/flac")).toBe("flac");
    expect(demuxerFor("audio/mpeg")).toBe("mp3");
    expect(demuxerFor("audio/aac")).toBe("aac");
    expect(demuxerFor("audio/mp4")).toBe("mov");
    expect(demuxerFor("application/x-mpegurl")).toBeNull();
    expect(demuxerFor("toString")).toBeNull();
    expect(demuxerFor(undefined)).toBeNull();
  });
  test("HTTPS only when hosted; plain HTTP only for the local stack's storage", () => {
    expect(protocolsFor(false)).toBe("https,tls,tcp");
    expect(protocolsFor(true)).toBe("http,tcp");
  });
  test("fixed: the whitelist and the demuxer come before the input, AAC at 192 kbit/s in MP4", () => {
    const a = previewArgs({ input: "https://s/x", output: "/tmp/o.m4a", demuxer: "wav", protocols: "https,tls,tcp" });
    const i = a.indexOf("-i");
    expect(a[a.indexOf("-protocol_whitelist") + 1]).toBe("https,tls,tcp");
    expect(a.indexOf("-protocol_whitelist")).toBeLessThan(i);
    expect(a[a.indexOf("-f") + 1]).toBe("wav");
    expect(a.indexOf("-f")).toBeLessThan(i);
    expect(a.slice(i)).toEqual(expect.arrayContaining(["-c:a", "aac", "-b:a", "192k", "mp4"]));
    expect(a.at(-1)).toBe("/tmp/o.m4a");
    // Stops 10 s past the 3-hour limit, so a longer version is caught (and its copy thrown away).
    expect(a[a.indexOf("-t") + 1]).toBe(String(PREVIEW_MAX_SECONDS + 10));
    expect(PREVIEW_MAX_SECONDS).toBe(10_800);
  });
  test("how far the copy got, from ffmpeg's progress lines", () => {
    expect(progressSeconds("out_time_us=1000000\nprogress=continue\nout_time_us=10801000000\nprogress=end\n")).toBe(10_801);
    expect(progressSeconds("progress=end\n")).toBeNull();
    expect(progressSeconds("")).toBeNull();
  });
});

test.describe("encodePreview (the real binary)", () => {
  let dir: string;
  let server: Server;
  let base: string;
  const requested: string[] = [];

  test.beforeAll(async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), "mixdown-ffmpeg-"));
    // Two seconds of a 440 Hz tone, 24-bit 48 kHz stereo, made by the same ffmpeg.
    const made = spawnSync(ffmpegPath(), [
      "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "sine=f=440:sample_rate=48000:d=2",
      "-ac", "2", "-c:a", "pcm_s24le", "-y", path.join(dir, "tone.wav"),
    ]);
    expect(made.status).toBe(0);
    // An HLS playlist posing as a WAV, pointing at a file the worker must never fetch.
    writeFileSync(path.join(dir, "playlist.wav"), `#EXTM3U\n#EXTINF:1,\nhttp://127.0.0.1:1/secret\n${dir}/tone.wav\n`);
    server = createServer((req, res) => {
      requested.push(req.url ?? "");
      try {
        res.end(readFileSync(path.join(dir, path.basename(req.url ?? ""))));
      } catch {
        res.statusCode = 404;
        res.end();
      }
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  test.afterAll(() => {
    server?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  test("makes an AAC preview in MP4 that starts where the original starts", async () => {
    const output = path.join(dir, "tone.m4a");
    const r = await encodePreview({ input: `${base}/tone.wav`, output, mimeType: "audio/wav", protocols: "http,tcp", timeoutMs: 30_000 });
    expect(r).toEqual({ ok: true });
    const probe = spawnSync(ffmpegPath(), ["-hide_banner", "-i", output]).stderr.toString();
    expect(probe).toMatch(/Audio: aac \(LC\)/);
    // The edit list hides the encoder's start-up samples: same length, starting at 0 (#159).
    expect(probe).toMatch(/Duration: 00:00:02\.0\d, start: 0\.000000/);
  });

  test("a playlist posing as a WAV, read with the hosted list, fails the job, and nothing else is fetched", async () => {
    // Storage over HTTPS, as R2 is (a throwaway self-signed certificate: ffmpeg doesn't verify it by default).
    const certDir = mkdtempSync(path.join(os.tmpdir(), "mixdown-tls-"));
    const made = spawnSync("openssl", [
      "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=127.0.0.1",
      "-keyout", path.join(certDir, "key.pem"), "-out", path.join(certDir, "cert.pem"),
    ]);
    expect(made.status).toBe(0);
    const seen: string[] = [];
    const tls = createHttpsServer(
      { key: readFileSync(path.join(certDir, "key.pem")), cert: readFileSync(path.join(certDir, "cert.pem")) },
      (req, res) => {
        seen.push(req.url ?? "");
        res.end(readFileSync(path.join(dir, "playlist.wav")));
      },
    );
    await new Promise<void>((r) => tls.listen(0, "127.0.0.1", r));
    try {
      requested.length = 0;
      const r = await encodePreview({
        input: `https://127.0.0.1:${(tls.address() as AddressInfo).port}/playlist.wav`,
        output: path.join(dir, "playlist.m4a"),
        mimeType: "audio/wav",
        protocols: protocolsFor(false),
        timeoutMs: 30_000,
      });
      expect(r.ok).toBe(false);
      expect(seen).toEqual(["/playlist.wav"]);
      expect(requested).toEqual([]);
    } finally {
      tls.closeAllConnections();
      tls.close();
      rmSync(certDir, { recursive: true, force: true });
    }
  });

  test("a local file is refused: only the storage's protocol is allowed", async () => {
    const r = await encodePreview({
      input: path.join(dir, "tone.wav"),
      output: path.join(dir, "local.m4a"),
      mimeType: "audio/wav",
      protocols: "http,tcp",
      timeoutMs: 30_000,
    });
    expect(r.ok).toBe(false);
  });

  test("a format we don't accept never starts ffmpeg", async () => {
    const r = await encodePreview({ input: `${base}/tone.wav`, output: path.join(dir, "x.m4a"), mimeType: "application/x-mpegurl", protocols: "http,tcp", timeoutMs: 1_000 });
    expect(r).toEqual({ ok: false, error: "unsupported format application/x-mpegurl" });
  });

  test("ffmpeg is killed at the time limit", async () => {
    // A server that never answers: ffmpeg waits on it until the limit.
    const stall = createServer(() => {});
    await new Promise<void>((r) => stall.listen(0, "127.0.0.1", r));
    try {
      const r = await encodePreview({
        input: `http://127.0.0.1:${(stall.address() as AddressInfo).port}/x.wav`,
        output: path.join(dir, "stall.m4a"),
        mimeType: "audio/wav",
        protocols: "http,tcp",
        timeoutMs: 500,
      });
      expect(r).toEqual({ ok: false, error: "ffmpeg timed out after 1 s", retryOnce: true });
    } finally {
      stall.closeAllConnections();
      stall.close();
    }
  });

  for (const [seconds, made] of [[60, "(exactly the limit) makes its preview"], [61, "is too long: the job gives up at once"]] as const) {
    test(`with the length limit scaled to 60 s, a ${seconds} s MP3 ${made}`, async () => {
      const mp3 = path.join(dir, `len${seconds}.mp3`);
      const done = spawnSync(ffmpegPath(), [
        "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", `sine=f=440:sample_rate=8000:d=${seconds}`,
        "-c:a", "libmp3lame", "-b:a", "8k", "-y", mp3,
      ]);
      expect(done.status).toBe(0);
      const r = await encodePreview({
        input: `${base}/len${seconds}.mp3`, output: path.join(dir, `len${seconds}.m4a`), mimeType: "audio/mpeg",
        protocols: "http,tcp", timeoutMs: 30_000, maxSeconds: 60,
      });
      if (seconds <= 60) expect(r).toEqual({ ok: true });
      else expect(r).toEqual({ ok: false, error: "too long: over 60 s", tooLong: true });
    });
  }

  test("a 500 MB MP3 (3.5 hours at 320 kbit/s) streams from storage until the time limit, then fails (retried once, then final)", async () => {
    // ADR 0026, Consequences: a lossy file near the upload limit is hours of audio. A minute of MP3 without a Xing
    // header, served 210 times over as one 500 MB file: nothing on disk, and ffmpeg reads it as storage serves it.
    const minute = path.join(dir, "minute.mp3");
    const made = spawnSync(ffmpegPath(), [
      "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "sine=f=440:sample_rate=44100:d=60",
      "-ac", "2", "-c:a", "libmp3lame", "-b:a", "320k", "-write_xing", "0", "-id3v2_version", "0", "-y", minute,
    ]);
    expect(made.status).toBe(0);
    const chunk = readFileSync(minute);
    const repeats = 210;
    let sent = 0;
    const long = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "audio/mpeg", "content-length": String(chunk.length * repeats) });
      let n = 0;
      const more = () => {
        while (n < repeats) {
          n++;
          sent += chunk.length;
          if (!res.write(chunk)) return void res.once("drain", more);
        }
        res.end();
      };
      res.on("error", () => {});
      more();
    });
    await new Promise<void>((r) => long.listen(0, "127.0.0.1", r));
    try {
      expect(chunk.length * repeats).toBeGreaterThan(500_000_000);
      const r = await encodePreview({
        input: `http://127.0.0.1:${(long.address() as AddressInfo).port}/long.mp3`,
        output: path.join(dir, "long.m4a"),
        mimeType: "audio/mpeg",
        protocols: "http,tcp",
        timeoutMs: 3_000,
      });
      // Killed at the limit while still encoding (not stalled, not finished): the job gives up at once.
      expect(r).toEqual({ ok: false, error: "ffmpeg timed out after 3 s", retryOnce: true });
      expect(sent).toBeGreaterThan(chunk.length);
      expect(sent).toBeLessThan(chunk.length * repeats);
    } finally {
      long.closeAllConnections();
      long.close();
    }
  });
});

test("parseStorageClaims: the well-formed ledger rows, nothing else (ADR 0027, #573)", () => {
  const claim = "a1111111-1111-4111-8111-111111111111";
  const del = { object_key: "w/t/v1-x.wav", reason: "delete", claim_id: claim };
  const up = { object_key: "w/t/", reason: "upload", claim_id: claim };
  expect(parseStorageClaims([del, up])).toEqual([del, up]);
  expect(parseStorageClaims([{ ...del, reason: "other" }, { ...del, claim_id: "x" }, { ...del, object_key: 1 }, null, 7])).toEqual([]);
  expect(parseStorageClaims(null)).toEqual([]);
  expect(parseStorageClaims({})).toEqual([]);
});
