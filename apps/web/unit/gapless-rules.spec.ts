// Gapless joins (#658, ADR 0029): which tracks are decoded, how long a decoded copy is, and the hand-over's match.
import { expect, test } from "@playwright/test";
import { alignCopy, canDecode, guessFrame, isRawAac, keptFrames, MATCH_MIN_SCORE, MAX_DECODE_MS } from "@/lib/gapless-rules";

test.describe("canDecode", () => {
  test("decodes a known length up to 20 minutes", () => {
    expect(canDecode(1)).toBe(true);
    expect(canDecode(MAX_DECODE_MS)).toBe(true);
  });
  test("not a longer track, an unknown length or a zero one", () => {
    expect(canDecode(MAX_DECODE_MS + 1)).toBe(false);
    expect(canDecode(null)).toBe(false);
    expect(canDecode(0)).toBe(false);
  });
});

test.describe("isRawAac", () => {
  const id3 = (size: number, footer = false) => [0x49, 0x44, 0x33, 4, 0, footer ? 0x10 : 0, 0, 0, size >> 7, size & 0x7f];
  test("an ADTS header (MPEG-4 and MPEG-2, with or without CRC)", () => {
    expect(isRawAac(new Uint8Array([0xff, 0xf1, 0x50, 0x80]))).toBe(true);
    expect(isRawAac(new Uint8Array([0xff, 0xf9, 0x50, 0x80]))).toBe(true);
    expect(isRawAac(new Uint8Array([0xff, 0xf0, 0x50, 0x80]))).toBe(true);
  });
  test("after an ID3v2 tag, with and without a footer", () => {
    expect(isRawAac(new Uint8Array([...id3(3), 0, 0, 0, 0xff, 0xf1]))).toBe(true);
    expect(isRawAac(new Uint8Array([...id3(200), ...new Array(200).fill(0), 0xff, 0xf1]))).toBe(true);
    expect(isRawAac(new Uint8Array([...id3(2, true), 0, 0, ...new Array(10).fill(0), 0xff, 0xf1]))).toBe(true);
  });
  test("after a tag bigger than 64 KB (cover art): the whole file is read, not its start", () => {
    const size = 100_000;
    const tag = [0x49, 0x44, 0x33, 4, 0, 0, (size >> 21) & 0x7f, (size >> 14) & 0x7f, (size >> 7) & 0x7f, size & 0x7f];
    expect(isRawAac(new Uint8Array([...tag, ...new Array(size).fill(0), 0xff, 0xf1]))).toBe(true);
  });
  test("not an MP3 frame (layer III, II or I), even after a tag", () => {
    expect(isRawAac(new Uint8Array([0xff, 0xfb, 0x90, 0x64]))).toBe(false);
    expect(isRawAac(new Uint8Array([0xff, 0xf3, 0x90, 0x64]))).toBe(false);
    expect(isRawAac(new Uint8Array([0xff, 0xfd, 0x90, 0x64]))).toBe(false);
    expect(isRawAac(new Uint8Array([0xff, 0xff, 0x90, 0x64]))).toBe(false);
    expect(isRawAac(new Uint8Array([...id3(1), 0, 0xff, 0xfb]))).toBe(false);
  });
  test("not M4A, WAV, FLAC or too few bytes", () => {
    expect(isRawAac(new TextEncoder().encode("\0\0\0 ftypM4A "))).toBe(false);
    expect(isRawAac(new TextEncoder().encode("RIFF....WAVE"))).toBe(false);
    expect(isRawAac(new TextEncoder().encode("fLaC"))).toBe(false);
    expect(isRawAac(new Uint8Array([0xff]))).toBe(false);
    expect(isRawAac(new Uint8Array([...id3(50), 0xff, 0xf1]))).toBe(false); // the tag runs past what was read
  });
});

test.describe("keptFrames", () => {
  test("cuts end padding left in (iOS M4A: 616 samples at 44.1 kHz) to the stored length", () => {
    expect(keptFrames(264_600 + 616, 44_100, 6000)).toBe(264_600);
  });
  test("keeps a copy within 2 ms of the stored length whole: a length rounded to the ms never cuts audio", () => {
    expect(keptFrames(264_622, 44_100, 6000)).toBe(264_622);
    expect(keptFrames(264_688, 44_100, 6000)).toBe(264_688); // exactly 2 ms over
    expect(keptFrames(264_689, 44_100, 6000)).toBe(264_600);
  });
  test("never more than decoded, at the context's rate", () => {
    expect(keptFrames(287_000, 48_000, 6000)).toBe(287_000);
    expect(keptFrames(288_700, 48_000, 6000)).toBe(288_000);
  });
  test("whole without a stored length", () => {
    expect(keptFrames(1000, 48_000, null)).toBe(1000);
    expect(keptFrames(1000, 48_000, 0)).toBe(1000);
  });
});

test("guessFrame moves the element's time on by how long ago the last frame played", () => {
  expect(guessFrame(2, 10, 480_000, 48_000)).toBe(96_000);
  expect(guessFrame(2, 10, 480_480, 48_000)).toBe(96_480);
  expect(guessFrame(2, 10.01, 480_000, 48_000)).toBe(95_520);
});

test.describe("alignCopy", () => {
  // Noise-like music: no period, so exactly one place matches.
  const noise = (n: number, seed = 7) => {
    const a = new Float32Array(n);
    let s = seed >>> 0;
    for (let i = 0; i < n; i++) {
      // mulberry32
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      a[i] = (((t ^ (t >>> 14)) >>> 0) / 4294967296 - 0.5) * 0.8;
    }
    return a;
  };
  const copy = noise(48_000);
  const windowAt = (end: number, len = 2048) => copy.slice(end - len + 1, end + 1);

  test("finds the window's end exactly, off the guess either way", () => {
    expect(alignCopy(windowAt(20_000), copy, 20_000)).toMatchObject({ ok: true, at: 20_000 });
    expect(alignCopy(windowAt(20_000), copy, 21_500)).toMatchObject({ ok: true, at: 20_000 });
    expect(alignCopy(windowAt(20_000), copy, 18_100)).toMatchObject({ ok: true, at: 20_000 });
  });
  test("a level change (the fade, the volume) doesn't move it", () => {
    const quiet = windowAt(30_000).map((v) => v * 0.3);
    expect(alignCopy(quiet, copy, 30_100)).toMatchObject({ ok: true, at: 30_000 });
  });
  test("out of reach of the guess, or another sound: no match", () => {
    const r = alignCopy(windowAt(20_000), copy, 30_000);
    expect(r.ok).toBe(false);
    expect(r.score).toBeLessThan(MATCH_MIN_SCORE);
    expect(alignCopy(noise(2048, 99), copy, 20_000).ok).toBe(false);
  });
  test("a repeating sound picks the equal match nearest the guess", () => {
    const tone = new Float32Array(48_000).map((_, i) => Math.sin((2 * Math.PI * i) / 100));
    const w = tone.slice(20_000 - 2047, 20_001);
    expect(alignCopy(w, tone, 20_030)).toMatchObject({ ok: true, at: 20_000 });
    expect(alignCopy(w, tone, 20_080)).toMatchObject({ ok: true, at: 20_100 });
  });
  test("silence lands on the guess, if the copy reaches it", () => {
    expect(alignCopy(new Float32Array(2048), copy, 12_345)).toEqual({ ok: true, at: 12_345, score: 1 });
    expect(alignCopy(new Float32Array(2048), copy, 100).ok).toBe(false);
    expect(alignCopy(new Float32Array(2048), copy, 48_000).ok).toBe(false);
  });
  test("never reads outside the copy near its edges", () => {
    expect(alignCopy(windowAt(2047), copy, 1000)).toMatchObject({ ok: true, at: 2047 });
    expect(alignCopy(windowAt(47_999), copy, 47_000)).toMatchObject({ ok: true, at: 47_999 });
  });
});
