// The FLAC writer behind the AIFF playback copy (#305, ADR 0021): the header our wrapper writes (STREAMINFO with the
// MD5, SEEKTABLE), the sample conversions (exact up to 24 bits, round-to-nearest 24-bit preview with clip counts), the
// MD5 layout of check 1, and check 2 refusing a damaged file. Runs libflac.js's WASM build, the one the Worker loads.
import { expect, test } from "@playwright/test";
import {
  canonicalBytes,
  copyDepth,
  encodeFlac,
  flacHeader,
  SEEK_EVERY_SEC,
  toInt32,
  verifyFlac,
  type FlacLib,
} from "../src/lib/flac-encoder";
import { Md5 } from "../src/lib/md5";
import type { PcmFormat } from "../src/lib/pcm-format";
import { loadFlac } from "./flac-lib";

let Flac: FlacLib;
test.beforeAll(async () => {
  Flac = await loadFlac();
});

const fmt = (f: Partial<PcmFormat>): PcmFormat => ({
  kind: "int",
  bytes: 2,
  channels: 2,
  sampleRate: 48000,
  dataStart: 0,
  dataBytes: 0,
  littleEndian: false,
  unsigned8: false,
  ...f,
});
const ab = (bytes: number[]) => Uint8Array.from(bytes).buffer;
const floats32 = (xs: number[]) => {
  const v = new DataView(new ArrayBuffer(xs.length * 4));
  xs.forEach((x, i) => v.setFloat32(i * 4, x));
  return v.buffer;
};

test.describe("flacHeader", () => {
  const streaminfo = Uint8Array.from({ length: 34 }, (_, i) => i + 1);
  const md5 = "00112233445566778899aabbccddeeff";

  test("fLaC, STREAMINFO (not last) with the MD5 in its last 16 bytes, then a last SEEKTABLE", () => {
    const h = flacHeader(streaminfo, md5, [
      { sample: 0, offset: 0, samples: 4096 },
      { sample: 12288, offset: 8923, samples: 4096 },
    ]);
    expect(Buffer.from(h.subarray(0, 4)).toString("latin1")).toBe("fLaC");
    expect([...h.subarray(4, 8)]).toEqual([0, 0, 0, 34]);
    expect([...h.subarray(8, 8 + 18)]).toEqual([...streaminfo.subarray(0, 18)]); // block sizes, rate, channels, bits, total
    expect(Buffer.from(h.subarray(26, 42)).toString("hex")).toBe(md5);
    expect([...h.subarray(42, 46)]).toEqual([0x83, 0, 0, 36]);
    const v = new DataView(h.buffer);
    expect([v.getBigUint64(46), v.getBigUint64(54), v.getUint16(62)]).toEqual([BigInt(0), BigInt(0), 4096]);
    expect([v.getBigUint64(64), v.getBigUint64(72), v.getUint16(80)]).toEqual([BigInt(12288), BigInt(8923), 4096]);
    expect(h.length).toBe(4 + 38 + 4 + 36);
  });

  test("an empty seek table is still a valid last block", () => {
    const h = flacHeader(streaminfo, md5, []);
    expect([...h.subarray(42)]).toEqual([0x83, 0, 0, 0]);
  });

  test("refuses a STREAMINFO that isn't 34 bytes or an MD5 that isn't 32 hex", () => {
    expect(() => flacHeader(new Uint8Array(33), md5, [])).toThrow();
    expect(() => flacHeader(streaminfo, md5.toUpperCase(), [])).toThrow();
    expect(() => flacHeader(streaminfo, md5.slice(1), [])).toThrow();
  });
});

test.describe("toInt32", () => {
  test("big-endian 8, 16 and 24-bit, signed", () => {
    expect([...toInt32(ab([0x7f, 0x80, 0xff]), fmt({ bytes: 1 })).pcm]).toEqual([127, -128, -1]);
    expect([...toInt32(ab([0x7f, 0xff, 0x80, 0x00, 0xff, 0xfe]), fmt({ bytes: 2 })).pcm]).toEqual([32767, -32768, -2]);
    expect([...toInt32(ab([0x7f, 0xff, 0xff, 0x80, 0, 0, 0xff, 0xff, 0xff]), fmt({ bytes: 3 })).pcm]).toEqual([8388607, -8388608, -1]);
  });

  test("little-endian (sowt, WAV), and 8-bit WAV's unsigned samples", () => {
    expect([...toInt32(ab([0xff, 0x7f, 0x00, 0x80]), fmt({ bytes: 2, littleEndian: true })).pcm]).toEqual([32767, -32768]);
    expect([...toInt32(ab([0xff, 0xff, 0x7f, 0x00, 0x00, 0x80]), fmt({ bytes: 3, littleEndian: true })).pcm]).toEqual([8388607, -8388608]);
    expect([...toInt32(ab([0, 128, 255]), fmt({ bytes: 1, littleEndian: true, unsigned8: true })).pcm]).toEqual([-128, 0, 127]);
  });

  test("float becomes 24-bit, rounded to nearest, no dither", () => {
    const step = 1 / 8388608;
    const r = toInt32(floats32([0, 0.5, -0.5, step * 0.49, step * 0.51, -step * 0.51, step * 1000.5]), fmt({ kind: "float", bytes: 4 }));
    expect([...r.pcm]).toEqual([0, 4194304, -4194304, 0, 1, -1, 1001]);
    expect(r.clipped).toBe(0);
  });

  test("float above full scale is clipped and counted, both ways; NaN is silence", () => {
    const r = toInt32(floats32([1, -1, 1.5, -1.25, 8388607 / 8388608, NaN, Infinity, -Infinity]), fmt({ kind: "float", bytes: 4 }));
    expect([...r.pcm]).toEqual([8388607, -8388608, 8388607, -8388608, 8388607, 0, 8388607, -8388608]);
    expect(r.clipped).toBe(5); // 1.0, 1.5, -1.25, +Inf, -Inf; -1.0 is exactly the 24-bit minimum
  });

  test("64-bit float, big-endian", () => {
    const v = new DataView(new ArrayBuffer(16));
    v.setFloat64(0, 0.25);
    v.setFloat64(8, -2);
    const r = toInt32(v.buffer, fmt({ kind: "float", bytes: 8 }));
    expect([...r.pcm]).toEqual([2097152, -8388608]);
    expect(r.clipped).toBe(1);
  });

  test("32-bit integer becomes 24-bit: divided by 256, rounded, clipped only at the top", () => {
    const v = new DataView(new ArrayBuffer(20));
    [2147483647, -2147483648, 383, 384, -385].forEach((x, i) => v.setInt32(i * 4, x));
    const r = toInt32(v.buffer, fmt({ bytes: 4 }));
    expect([...r.pcm]).toEqual([8388607, -8388608, 1, 2, -2]);
    expect(r.clipped).toBe(1); // 2147483647 / 256 rounds to 8388608
  });
});

test.describe("canonicalBytes (check 1's layout)", () => {
  test("big-endian samples are byte-swapped; little-endian ones copied", () => {
    expect([...canonicalBytes(ab([1, 2, 3, 4]), fmt({ bytes: 2 }))]).toEqual([2, 1, 4, 3]);
    expect([...canonicalBytes(ab([1, 2, 3, 4, 5, 6]), fmt({ bytes: 3 }))]).toEqual([3, 2, 1, 6, 5, 4]);
    expect([...canonicalBytes(ab([1, 2, 3, 4]), fmt({ bytes: 2, littleEndian: true }))]).toEqual([1, 2, 3, 4]);
    expect([...canonicalBytes(ab([0x80, 0x7f]), fmt({ bytes: 1 }))]).toEqual([0x80, 0x7f]);
    expect([...canonicalBytes(ab([0, 128, 255]), fmt({ bytes: 1, littleEndian: true, unsigned8: true }))]).toEqual([0x80, 0, 0x7f]);
  });

  test("matches toInt32 written out little-endian, sample for sample", () => {
    const src = Uint8Array.from({ length: 3 * 64 }, (_, i) => (i * 37 + 11) & 255);
    const f = fmt({ bytes: 3 });
    const pcm = toInt32(src.buffer, f).pcm;
    const le = new Uint8Array(pcm.length * 3);
    pcm.forEach((x, i) => le.set([x & 255, (x >> 8) & 255, (x >> 16) & 255], i * 3));
    expect([...canonicalBytes(src.buffer, f)]).toEqual([...le]);
  });

  test("refuses a preview's source (float, 32-bit)", () => {
    expect(() => canonicalBytes(ab([0, 0, 0, 0]), fmt({ kind: "float", bytes: 4 }))).toThrow();
    expect(() => canonicalBytes(ab([0, 0, 0, 0]), fmt({ bytes: 4 }))).toThrow();
  });
});

test("copyDepth: lossless at the container depth up to 24 bits, else a 24-bit preview", () => {
  expect(copyDepth({ kind: "int", bytes: 1 })).toEqual({ bits: 8, preview: false });
  expect(copyDepth({ kind: "int", bytes: 2 })).toEqual({ bits: 16, preview: false });
  expect(copyDepth({ kind: "int", bytes: 3 })).toEqual({ bits: 24, preview: false });
  expect(copyDepth({ kind: "int", bytes: 4 })).toEqual({ bits: 24, preview: true });
  expect(copyDepth({ kind: "float", bytes: 4 })).toEqual({ bits: 24, preview: true });
  expect(copyDepth({ kind: "float", bytes: 8 })).toEqual({ bits: 24, preview: true });
});

/** 2 s of a stereo 16-bit tone at 44.1 kHz, encoded, with the MD5 of its PCM in FLAC's layout. */
function encodeTone(seconds = 2) {
  const rate = 44100;
  const frames = rate * seconds;
  const pcm = new Int32Array(frames * 2);
  for (let i = 0; i < frames; i++) {
    pcm[i * 2] = Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / rate));
    pcm[i * 2 + 1] = Math.round(8000 * Math.sin((2 * Math.PI * 660 * i) / rate));
  }
  const le = new Uint8Array(pcm.length * 2);
  pcm.forEach((x, i) => le.set([x & 255, (x >> 8) & 255], i * 2));
  const enc = encodeFlac(Flac, { sampleRate: rate, channels: 2, bits: 16, totalFrames: frames });
  for (let at = 0; at < pcm.length; at += 2 * 10000) enc.write(pcm.subarray(at, Math.min(at + 2 * 10000, pcm.length)));
  return { copy: enc.finish(), md5: new Md5().update(le).digestHex(), frames };
}

test.describe("encodeFlac and verifyFlac", () => {
  test("STREAMINFO holds libFLAC's MD5 of the input, and a seek point every 0.25 s", () => {
    const { copy, md5 } = encodeTone(2);
    expect(copy.md5).toBe(md5);
    const file = Buffer.concat(copy.parts);
    expect(file.subarray(26, 42).toString("hex")).toBe(md5);
    expect(file[42]).toBe(0x83);
    const points = ((file[43] << 16) | (file[44] << 8) | file[45]) / 18;
    expect(points).toBe(copy.seekPoints);
    // One point per 0.25 s, at frame boundaries (4096 samples here): within one frame of the target.
    expect(points).toBeGreaterThanOrEqual(Math.floor(2 / SEEK_EVERY_SEC) - 1);
    expect(points).toBeLessThanOrEqual(Math.ceil(2 / SEEK_EVERY_SEC) + 1);
    const v = new DataView(file.buffer, file.byteOffset);
    let last = -BigInt(1);
    for (let i = 0; i < points; i++) {
      const sample = v.getBigUint64(46 + i * 18);
      expect(sample > last).toBe(true);
      last = sample;
    }
    expect(v.getBigUint64(46)).toBe(BigInt(0));
    expect(v.getBigUint64(54)).toBe(BigInt(0)); // the first frame starts right after the header
  });

  test("check 2 passes on the finished file", () => {
    const { copy, md5, frames } = encodeTone(1);
    expect(verifyFlac(Flac, copy.parts, { md5, totalFrames: frames, channels: 2, bits: 16 })).toBe(true);
  });

  test("check 2 fails on a damaged frame, a zeroed or wrong MD5, a missing frame, or the wrong shape", () => {
    const { copy, md5, frames } = encodeTone(1);
    const want = { md5, totalFrames: frames, channels: 2, bits: 16 };
    const file = Buffer.concat(copy.parts);
    const headerBytes = copy.parts[0].length;

    const damaged = Uint8Array.from(file);
    damaged[headerBytes + 2000] ^= 0x10;
    expect(verifyFlac(Flac, [damaged], want), "damaged frame").toBe(false);

    const zeroed = Uint8Array.from(file);
    zeroed.fill(0, 26, 42); // libFLAC skips its own MD5 check then; ours still runs
    expect(verifyFlac(Flac, [zeroed], want), "zeroed MD5").toBe(false);

    const wrongMd5 = Uint8Array.from(file);
    wrongMd5[30] ^= 1;
    expect(verifyFlac(Flac, [wrongMd5], { ...want, md5: md5 }), "header MD5 differs").toBe(false);

    expect(verifyFlac(Flac, copy.parts.slice(0, -1), want), "last frame missing").toBe(false);
    expect(verifyFlac(Flac, copy.parts, { ...want, md5: "0".repeat(32) }), "another expected MD5").toBe(false);
    expect(verifyFlac(Flac, copy.parts, { ...want, channels: 1 }), "channels").toBe(false);
    expect(verifyFlac(Flac, copy.parts, { ...want, bits: 24 }), "bits").toBe(false);
  });

  test("finish refuses a stream shorter than promised", () => {
    const enc = encodeFlac(Flac, { sampleRate: 44100, channels: 1, bits: 16, totalFrames: 10000 });
    enc.write(new Int32Array(5000));
    expect(() => enc.finish()).toThrow();
  });
});
