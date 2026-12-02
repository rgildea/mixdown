// The download's file name (#92). E2E (download.spec.ts) proves the route signs the original's key, under its original
// name, only for the current version; these cover the header's edge cases.
import { expect, test } from "@playwright/test";
import { attachmentDisposition } from "../src/lib/download-rules";

test("a plain ASCII name is kept exactly, in both forms", () => {
  expect(attachmentDisposition("Overpass_v3_vocal_up.wav")).toBe(
    `attachment; filename="Overpass_v3_vocal_up.wav"; filename*=UTF-8''Overpass_v3_vocal_up.wav`,
  );
});

test("spaces and punctuation stay in the name; filename* percent-encodes them", () => {
  expect(attachmentDisposition("Mix (final) it's 2*.aif")).toBe(
    `attachment; filename="Mix (final) it's 2*.aif"; filename*=UTF-8''Mix%20%28final%29%20it%27s%202%2A.aif`,
  );
  expect(attachmentDisposition(" leading.wav")).toContain(`filename=" leading.wav"`);
});

test("non-ASCII is exact in filename* and _ in the ASCII stand-in", () => {
  expect(attachmentDisposition("Café – mix.flac")).toBe(
    `attachment; filename="Caf_ _ mix.flac"; filename*=UTF-8''Caf%C3%A9%20%E2%80%93%20mix.flac`,
  );
  // An emoji is two UTF-16 units: one _ each in the stand-in, four bytes in filename*.
  expect(attachmentDisposition("🎸.wav")).toBe(`attachment; filename="__.wav"; filename*=UTF-8''%F0%9F%8E%B8.wav`);
});

test("quotes and percent signs can't break or be decoded in the ASCII stand-in", () => {
  expect(attachmentDisposition(`say "hi" 100%.wav`)).toBe(
    `attachment; filename="say _hi_ 100_.wav"; filename*=UTF-8''say%20%22hi%22%20100%25.wav`,
  );
});

test("path separators and control characters become _ in both forms", () => {
  expect(attachmentDisposition("../../etc/passwd")).toBe(
    `attachment; filename=".._.._etc_passwd"; filename*=UTF-8''.._.._etc_passwd`,
  );
  expect(attachmentDisposition("a\\b.wav")).toContain(`filename="a_b.wav"`);
  expect(attachmentDisposition("a\r\nContent-Type: x.wav")).toBe(
    `attachment; filename="a__Content-Type: x.wav"; filename*=UTF-8''a__Content-Type%3A%20x.wav`,
  );
  expect(attachmentDisposition("tab\there\u007f.wav")).toContain(`filename="tab_here_.wav"`);
});

test("a lone surrogate doesn't throw; an empty name falls back to download", () => {
  expect(attachmentDisposition("bad\uD800.wav")).toBe(`attachment; filename="bad_.wav"; filename*=UTF-8''bad%EF%BF%BD.wav`);
  expect(attachmentDisposition("")).toBe(`attachment; filename="download"; filename*=UTF-8''download`);
});

test("the header is always printable ASCII", () => {
  for (const name of ["Café.wav", "🎸", "a\u0000b", "日本語ミックス.aiff", "\uDC00"]) {
    expect(attachmentDisposition(name)).toMatch(/^[\x20-\x7e]+$/);
  }
});
