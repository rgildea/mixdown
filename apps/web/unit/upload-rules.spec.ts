// Upload rules (ADR 0003), shared by the new-song form and the server. E2E (server-checks.spec.ts) proves
// the server enforces them; these cover the edge cases.
import { expect, test } from "@playwright/test";
import { checkUpload, formatBytes, MAX_UPLOAD_BYTES } from "../src/lib/upload-rules";

test("WAV and MP3 are accepted by extension, in any case, with one canonical type", () => {
  expect(checkUpload({ name: "mix.wav", size: 1 })).toEqual({ ok: true, contentType: "audio/wav", ext: "wav" });
  expect(checkUpload({ name: "Mix v2.FINAL.WAV", size: 1 })).toEqual({ ok: true, contentType: "audio/wav", ext: "wav" });
  expect(checkUpload({ name: "mix.Mp3", size: 1 })).toEqual({ ok: true, contentType: "audio/mpeg", ext: "mp3" });
});

test("other extensions are refused, including prototype properties", () => {
  for (const name of ["mix.aiff", "mix.flac", "mix", "mix.wav.zip", "x.constructor", "x.__proto__", "x.toString", "mix."]) {
    expect(checkUpload({ name, size: 1 }), name).toEqual({ ok: false, error: "Only WAV or MP3 files can be uploaded." });
  }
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
