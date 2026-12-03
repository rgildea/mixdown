// Upload rules (ADR 0003), shared by the new-track form and the server. E2E (server-checks.spec.ts) proves
// the server enforces them; these cover the edge cases.
import { expect, test } from "@playwright/test";
import { ACCEPT_ATTR, checkUpload, formatBytes, MAX_COPY_BYTES, MAX_UPLOAD_BYTES, needsPlaybackCopy } from "../src/lib/upload-rules";

test("WAV, AIFF, FLAC, MP3, AAC and M4A are accepted by extension, in any case, with one canonical type", () => {
  const cases = [
    ["mix.wav", "audio/wav", "wav"],
    ["Mix v2.FINAL.WAV", "audio/wav", "wav"],
    ["master.aiff", "audio/aiff", "aiff"], // #305
    ["MASTER.AIFF", "audio/aiff", "aiff"],
    ["master.aif", "audio/aiff", "aif"],
    ["master.AIF", "audio/aiff", "aif"],
    ["mix.flac", "audio/flac", "flac"],
    ["MIX.FLAC", "audio/flac", "flac"],
    ["mix.Mp3", "audio/mpeg", "mp3"],
    ["rough.aac", "audio/aac", "aac"],
    ["rough.AAC", "audio/aac", "aac"],
    ["bounce.m4a", "audio/mp4", "m4a"],
    ["bounce.M4A", "audio/mp4", "m4a"],
  ] as const;
  for (const [name, contentType, ext] of cases) {
    expect(checkUpload({ name, size: 1 }), name).toEqual({ ok: true, contentType, ext });
  }
});

test("other extensions are refused, including prototype properties", () => {
  for (const name of [
    "mix.aifc", // AIFF-C is accepted as .aiff or .aif (#305), not under its own extension
    "mix.ogg",
    "mix.opus",
    "mix.mp4", // video container: M4A is the audio one
    "mix.m4b",
    "mix.alac",
    "mix.flac.zip",
    "mix",
    "mix.wav.zip",
    "x.constructor",
    "x.__proto__",
    "x.toString",
    "mix.",
  ]) {
    expect(checkUpload({ name, size: 1 }), name).toEqual({
      ok: false,
      error: "Only WAV, AIFF, FLAC, MP3, AAC or M4A files can be uploaded.",
    });
  }
});

test("the file picker filter lists every accepted extension", () => {
  for (const ext of [".wav", ".aiff", ".aif", ".flac", ".mp3", ".aac", ".m4a"]) expect(ACCEPT_ATTR.split(",")).toContain(ext);
  expect(ACCEPT_ATTR.split(",")).not.toContain(".aifc");
});

test("the size must be a positive whole number, at most 500 MB", () => {
  expect(checkUpload({ name: "mix.wav", size: 0 })).toEqual({ ok: false, error: "That file is empty." });
  expect(checkUpload({ name: "mix.wav", size: -1 })).toEqual({ ok: false, error: "That file is empty." });
  expect(checkUpload({ name: "mix.wav", size: MAX_UPLOAD_BYTES }).ok).toBe(true);
  expect(checkUpload({ name: "mix.wav", size: MAX_UPLOAD_BYTES + 1 })).toEqual({
    ok: false,
    error: "That file is 501 MB. The limit is 500 MB.",
  });
  expect(checkUpload({ name: "mix.wav", size: 600 * 1024 * 1024 })).toEqual({
    ok: false,
    error: "That file is 600 MB. The limit is 500 MB.",
  });
});

test("untrusted input of the wrong type is refused", () => {
  const invalid = { ok: false, error: "Invalid file." };
  for (const file of [
    { name: "mix.wav", size: 1.5 },
    { name: "mix.wav", size: NaN },
    { name: "mix.wav", size: Infinity },
    { name: "mix.wav", size: "1" },
    { name: "mix.wav", size: 2 ** 53 },
    { name: ["mix.wav"], size: 1 },
    { name: undefined, size: 1 },
  ]) {
    expect(checkUpload(file), JSON.stringify(file)).toEqual(invalid);
  }
});

test("formatBytes: KB under 1 MB (never 0 KB), else MB with one decimal", () => {
  expect(formatBytes(1)).toBe("1 KB");
  expect(formatBytes(1536)).toBe("2 KB");
  expect(formatBytes(1024 * 1024 - 1)).toBe("1024 KB");
  expect(formatBytes(1024 * 1024)).toBe("1.0 MB");
  expect(formatBytes(42.25 * 1024 * 1024)).toBe("42.3 MB");
});

test("only AIFF plays from a FLAC copy (ADR 0021)", () => {
  expect(needsPlaybackCopy("audio/aiff")).toBe(true);
  for (const t of ["audio/wav", "audio/x-wav", "audio/flac", "audio/mpeg", "audio/aac", "audio/mp4"]) expect(needsPlaybackCopy(t), t).toBe(false);
});

test("a playback copy may be a little larger than the largest upload (verbatim FLAC frames, #305)", () => {
  // Worst case is the AIFF's PCM plus a frame header per block and a seek point per 0.25 s: well under 1%.
  expect(MAX_COPY_BYTES).toBeGreaterThan(MAX_UPLOAD_BYTES * 1.005);
  expect(Number.isSafeInteger(MAX_COPY_BYTES)).toBe(true);
});
