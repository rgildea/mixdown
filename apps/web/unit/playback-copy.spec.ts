// The AIFF playback copy (#305, ADR 0021), end to end in Node with the real libflac.js build the Worker loads: the
// generated fixtures (tones, not music) become FLAC files that ffmpeg-free checks prove lossless, or a 24-bit preview
// with an exact clip count. Header-writer and conversion edge cases are in flac-encoder.spec.ts.
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { makePlaybackCopy, secondsLeft } from "../src/lib/playback-copy";
import type { FlacLib } from "../src/lib/flac-encoder";
import { loadFlac } from "./flac-lib";
import { blob, chunk, commBody, form, ssndBody } from "./aiff-builder";
import { createHash } from "node:crypto";

const bytes = (name: string) => readFileSync(path.join(__dirname, "..", "e2e", "fixtures", name));
const fixture = (name: string) => new Blob([new Uint8Array(bytes(name))]);
const md5 = (b: Uint8Array) => createHash("md5").update(b).digest("hex");

/** The samples of a fixture (ffmpeg writes COMM, then SSND with offset 0, last), byte-swapped to little-endian. */
function samplesLE(name: string, bytesPerSample: number): Buffer {
  const file = bytes(name);
  const at = file.indexOf("SSND") + 16;
  const out = Buffer.from(file.subarray(at));
  for (let i = 0; i < out.length; i += bytesPerSample) out.subarray(i, i + bytesPerSample).reverse();
  return out;
}

let Flac: FlacLib;
test.beforeAll(async () => {
  Flac = await loadFlac();
});

test("a 16-bit AIFF becomes a lossless FLAC whose MD5 is the AIFF's PCM", async () => {
  const progress: number[] = [];
  const copy = await makePlaybackCopy(Flac, fixture("tone-3s.aiff"), (f) => progress.push(f));
  expect(copy).toMatchObject({ ok: true, kind: "lossless", clipped: 0, source: { format: "int", bits: 16 } });
  if (!copy.ok) return;
  const flac = Buffer.concat(copy.parts);
  expect(flac.subarray(0, 4).toString("latin1")).toBe("fLaC");
  expect(copy.bytes).toBe(flac.length);
  expect(copy.bytes).toBeLessThan(bytes("tone-3s.aiff").length);
  // Node's MD5 of the AIFF's samples, as FLAC lays them out (ffmpeg decodes the copy to these bytes too).
  expect(copy.md5).toBe(md5(samplesLE("tone-3s.aiff", 2)));
  expect(copy.sha256).toBe(createHash("sha256").update(flac).digest("hex"));
  expect(progress.at(-1)).toBeCloseTo(1, 5);
  expect(progress).toEqual(progress.toSorted((a, b) => a - b));
});

test("a 24-bit AIFF is lossless too", async () => {
  const copy = await makePlaybackCopy(Flac, fixture("tone-1s-24bit.aif"));
  expect(copy).toMatchObject({
    ok: true,
    kind: "lossless",
    clipped: 0,
    md5: md5(samplesLE("tone-1s-24bit.aif", 3)),
    source: { format: "int", bits: 24 },
  });
});

test("AIFF-C sowt (little-endian) is lossless, its bytes already in FLAC's layout", async () => {
  const samples = Buffer.alloc(2 * 2 * 3000);
  for (let i = 0; i < samples.length / 2; i++) samples.writeInt16LE(Math.round(9000 * Math.sin(i / 7)), i * 2);
  const file = form("AIFC", chunk("COMM", commBody({ frames: 3000, compression: "sowt" })), chunk("SSND", ssndBody(samples)));
  expect(await makePlaybackCopy(Flac, blob(file))).toMatchObject({ ok: true, kind: "lossless", md5: md5(samples) });
});

test("a 32-bit float AIFF becomes a 24-bit preview with every clipped sample counted", async () => {
  // The fixture's left channel is 1.25 × a sine, so it goes over full scale; the right channel never does.
  const file = bytes("tone-1s-float-clipped.aif");
  const at = file.indexOf("SSND") + 16;
  let over = 0;
  for (let i = at; i + 4 <= file.length; i += 4) {
    const x = Math.round(file.readFloatBE(i) * 8388608);
    if (x > 8388607 || x < -8388608) over++;
  }
  expect(over).toBeGreaterThan(1000);
  const copy = await makePlaybackCopy(Flac, fixture("tone-1s-float-clipped.aif"));
  expect(copy).toMatchObject({ ok: true, kind: "preview_24bit", clipped: over, source: { format: "float", bits: 32 } });
});

test("a 32-bit integer AIFF is a preview too, and clips nothing below the 24-bit maximum", async () => {
  const samples = Buffer.alloc(4 * 2 * 2000);
  for (let i = 0; i < samples.length / 4; i++) samples.writeInt32BE(Math.round(2 ** 30 * Math.sin(i / 5)), i * 4);
  const file = form("AIFF", chunk("COMM", commBody({ bits: 32, frames: 2000 })), chunk("SSND", ssndBody(samples)));
  expect(await makePlaybackCopy(Flac, blob(file))).toMatchObject({
    ok: true,
    kind: "preview_24bit",
    clipped: 0,
    source: { format: "int", bits: 32 },
  });
});

test("a compressed or unreadable AIFF gets no copy", async () => {
  expect(await makePlaybackCopy(Flac, fixture("tone-1s-ima4.aif"))).toEqual({ ok: false, reason: "unreadable" });
  expect(await makePlaybackCopy(Flac, fixture("tone-5s.flac"))).toEqual({ ok: false, reason: "unreadable" });
  const empty = form("AIFF", chunk("COMM", commBody({ frames: 0 })), chunk("SSND", ssndBody(Buffer.alloc(0))));
  expect(await makePlaybackCopy(Flac, blob(empty))).toEqual({ ok: false, reason: "unreadable" });
});

test("check 1 refuses a copy whose encoder input differs from the AIFF's samples", async () => {
  // An encoder that receives one wrong sample: libFLAC's MD5 is then of other PCM than the file's own bytes.
  const tampered: FlacLib = {
    ...Flac,
    FLAC__stream_encoder_process_interleaved: (enc, pcm, frames) => {
      const copy = Int32Array.from(pcm);
      copy[0] ^= 1;
      return Flac.FLAC__stream_encoder_process_interleaved(enc, copy, frames);
    },
  };
  expect(await makePlaybackCopy(tampered, fixture("tone-3s.aiff"))).toEqual({ ok: false, reason: "check-failed" });
});


test("secondsLeft: only once it's worth saying, from the rate so far", () => {
  expect(secondsLeft(0.5, 1.9)).toBeNull(); // under 2 s: a Mac is usually done by now
  expect(secondsLeft(0.04, 10)).toBeNull(); // too early to measure
  expect(secondsLeft(1, 10)).toBeNull();
  expect(secondsLeft(0.5, 4)).toBe(4);
  expect(secondsLeft(0.25, 3)).toBe(9);
  expect(secondsLeft(0.99, 3)).toBe(1); // never "0 s"
  expect(secondsLeft(0.1, 3)).toBe(30); // 27 s, in 5 s steps above 20
  expect(secondsLeft(0.1, 2.5)).toBe(25); // 22.5 s
});
