import { expect, test } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { createReadStream, mkdtempSync, rmSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { ENCODE_TIMEOUT_MS } from "../src/lib/audio-job-rules";
import { encodePreview, ffmpegPath, PREVIEW_MAX_SECONDS } from "../src/lib/ffmpeg";

// The 3-hour preview limit at full size (ADR 0026, point 8, #455), with the real binary and the real time limit. Long
// compressed files are made at a low bit rate (8 kHz mono MP3: a few MB for 3 hours); the encode still runs through
// every sample, so these take minutes, which is why they run here, alone, after the rest (*.serial.spec.ts), and not
// in the unit tests (which cover the same rules with the limit scaled down). No browser, no stack.

test.describe.configure({ mode: "serial" });
// Skipped for now (#633): these encodes added ~2.5 min to every CI run, after the rest. Bring them back in a cheaper
// form when #633 is picked up. The unit tests still cover the same rules with the limit scaled down.
test.skip(true, "Skipped for now (#633): ~2.5 min per CI run");

let dir: string;
let server: Server;
let base: string;

/** A sine tone of `seconds`, 8 kHz mono MP3 at 8 kbit/s. */
function longMp3(name: string, seconds: number) {
  const made = spawnSync(ffmpegPath(), [
    "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", `sine=f=440:sample_rate=8000:d=${seconds}`,
    "-c:a", "libmp3lame", "-b:a", "8k", "-y", path.join(dir, name),
  ]);
  expect(made.status, made.stderr.toString()).toBe(0);
}

/** The copy's length in seconds, as ffmpeg reads it. */
function lengthOf(file: string): number {
  const m = /Duration: (\d+):(\d+):(\d+\.\d+)/.exec(spawnSync(ffmpegPath(), ["-hide_banner", "-i", file]).stderr.toString());
  expect(m).not.toBeNull();
  return Number(m![1]) * 3600 + Number(m![2]) * 60 + Number(m![3]);
}

test.beforeAll(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), "mixdown-long-"));
  server = createServer((req, res) => {
    const file = path.join(dir, path.basename(req.url ?? ""));
    try {
      res.writeHead(200, { "content-type": "audio/mpeg", "content-length": String(statSync(file).size) });
      createReadStream(file).pipe(res);
    } catch {
      res.statusCode = 404;
      res.end();
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterAll(() => {
  server?.closeAllConnections();
  server?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

test("two versions just under 3 hours, encoded at once, both get their whole preview within the time limit", async () => {
  test.setTimeout(ENCODE_TIMEOUT_MS + 120_000);
  const seconds = PREVIEW_MAX_SECONDS - 10;
  longMp3("under.mp3", seconds);
  const outs = [path.join(dir, "under-a.m4a"), path.join(dir, "under-b.m4a")];
  const started = Date.now();
  const results = await Promise.all(
    outs.map((output) =>
      encodePreview({ input: `${base}/under.mp3`, output, mimeType: "audio/mpeg", protocols: "http,tcp", timeoutMs: ENCODE_TIMEOUT_MS }),
    ),
  );
  console.log(`two ${seconds} s encodes at once: ${Math.round((Date.now() - started) / 1000)} s`);
  expect(results).toEqual([{ ok: true }, { ok: true }]);
  for (const out of outs) expect(Math.abs(lengthOf(out) - seconds)).toBeLessThan(0.5);
});

test("a version just over 3 hours is too long: no preview, and the job gives up at once", async () => {
  test.setTimeout(ENCODE_TIMEOUT_MS + 120_000);
  longMp3("over.mp3", PREVIEW_MAX_SECONDS + 30);
  const r = await encodePreview({
    input: `${base}/over.mp3`, output: path.join(dir, "over.m4a"), mimeType: "audio/mpeg", protocols: "http,tcp", timeoutMs: ENCODE_TIMEOUT_MS,
  });
  expect(r).toEqual({ ok: false, error: "too long: over 3 hours", tooLong: true });
});
