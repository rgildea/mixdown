import { expect, test } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { demuxerFor, encodePreview, ffmpegPath, previewArgs, protocolsFor } from "../src/lib/ffmpeg";
import { isPreviewState, mayStartJob, parseClaim, PREVIEW_TEXT, RUN_START_WINDOW_MS, refreshEveryMs } from "../src/lib/audio-job-rules";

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
  });
});

test("a run starts jobs only within its first five minutes", () => {
  expect(mayStartJob(0, 0)).toBe(true);
  expect(mayStartJob(0, RUN_START_WINDOW_MS - 1)).toBe(true);
  expect(mayStartJob(0, RUN_START_WINDOW_MS)).toBe(false);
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
  expect(isPreviewState("done")).toBe(false);
  expect(Object.values(PREVIEW_TEXT).join(" ")).not.toMatch(/preview copy/i);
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
  test("HTTPS only, unless storage is the local stack's plain HTTP", () => {
    expect(protocolsFor("https://acct.r2.cloudflarestorage.com/b/k?X-Amz=1")).toBe("https,tls,tcp");
    expect(protocolsFor("http://127.0.0.1:55340/b/k")).toBe("http,tcp");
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

  test("a playlist posing as a WAV fails the job, and nothing else is fetched", async () => {
    requested.length = 0;
    const r = await encodePreview({
      input: `${base}/playlist.wav`,
      output: path.join(dir, "playlist.m4a"),
      mimeType: "audio/wav",
      protocols: "http,tcp",
      timeoutMs: 30_000,
    });
    expect(r.ok).toBe(false);
    expect(requested).toEqual(["/playlist.wav"]);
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
      expect(r).toEqual({ ok: false, error: "ffmpeg timed out after 1 s" });
    } finally {
      stall.closeAllConnections();
      stall.close();
    }
  });
});
