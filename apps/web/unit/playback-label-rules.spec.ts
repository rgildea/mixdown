// What's-playing label (#227): one case per stored format and AIFF copy kind, plus the studio's clip note.
import { expect, test } from "@playwright/test";
import { clipNote, playbackLabel, PREVIEW_LABEL, sourceDepth } from "../src/lib/playback-label-rules";

test("WAV and FLAC originals are Lossless, each saying which original", () => {
  const wav = playbackLabel({ mime_type: "audio/wav", playback_kind: null });
  expect(wav).toMatchObject({ tag: "Lossless", strong: true, title: "Lossless" });
  expect(wav?.text).toContain("original WAV");
  const flac = playbackLabel({ mime_type: "audio/flac" });
  expect(flac).toMatchObject({ tag: "Lossless", strong: true });
  expect(flac?.text).toContain("original FLAC");
});

test("an AIFF's bit-exact copy is Lossless and says it's a checked FLAC copy", () => {
  const l = playbackLabel({ mime_type: "audio/aiff", playback_kind: "lossless" });
  expect(l).toMatchObject({ tag: "Lossless", strong: true });
  expect(l?.text).toContain("FLAC copy, checked to match it sample for sample");
});

test("an AIFF above 24 bits is a 24-bit preview that names the studio's format", () => {
  const preview = (source_sample_format: string | null, source_bits: number | null) =>
    playbackLabel({ mime_type: "audio/aiff", playback_kind: "preview_24bit", source_sample_format, source_bits });
  expect(preview("float", 32)).toMatchObject({ tag: "24-bit preview", strong: true, title: "24-bit preview" });
  expect(preview("float", 32)?.text).toMatch(/^The studio's file is 32-bit float\. You're hearing it rounded to 24 bits/);
  expect(preview("float", 64)?.text).toContain("is 64-bit float.");
  expect(preview("int", 32)?.text).toContain("is 32-bit.");
});

test("a preview saved before the format was stored says only that it's above 24 bits", () => {
  for (const [fmt, bits] of [[null, null], ["float", null], [null, 32], ["double", 64], ["int", 0], ["int", 65], ["int", 24.5]] as const) {
    const l = playbackLabel({ mime_type: "audio/aiff", playback_kind: "preview_24bit", source_sample_format: fmt, source_bits: bits });
    expect(l?.text, `${fmt} ${bits}`).toContain("The studio's file is above 24 bits.");
  }
  expect(playbackLabel({ mime_type: "audio/aiff", playback_kind: "preview_24bit" })?.text).toContain("above 24 bits");
});

test("sourceDepth says it as the upload hint does", () => {
  expect(sourceDepth({ source_sample_format: "float", source_bits: 32 })).toBe("32-bit float");
  expect(sourceDepth({ source_sample_format: "int", source_bits: 32 })).toBe("32-bit");
  expect(sourceDepth({ source_sample_format: "int", source_bits: 16 })).toBe("16-bit");
  expect(sourceDepth({})).toBeNull();
});

test("an AIFF with no copy, or an unknown kind, gets no tag rather than a wrong one", () => {
  expect(playbackLabel({ mime_type: "audio/aiff", playback_kind: null })).toBeNull();
  expect(playbackLabel({ mime_type: "audio/aiff" })).toBeNull();
  expect(playbackLabel({ mime_type: "audio/aiff", playback_kind: "something" })).toBeNull();
});

test("lossy uploads show the codec, quiet, and say detail was lost", () => {
  const mp3 = playbackLabel({ mime_type: "audio/mpeg" });
  expect(mp3).toMatchObject({ tag: "MP3", strong: false, title: "MP3, compressed" });
  expect(mp3?.text).toContain("an MP3 file, so some detail was lost");
  for (const mime_type of ["audio/aac", "audio/mp4"]) {
    const aac = playbackLabel({ mime_type });
    expect(aac, mime_type).toMatchObject({ tag: "AAC", strong: false, title: "AAC, compressed" });
    expect(aac?.text, mime_type).toContain("an AAC file");
  }
});

test("unknown or non-canonical types get no tag", () => {
  for (const mime_type of ["", "audio/x-wav", "audio/ogg", "video/mp4", "AUDIO/WAV"]) {
    expect(playbackLabel({ mime_type }), mime_type).toBeNull();
  }
});

test("the clip note shows only for a preview that clipped, with a grouped count", () => {
  const float32 = { source_sample_format: "float", source_bits: 32 };
  expect(clipNote({ playback_kind: "preview_24bit", playback_clipped_samples: 1204, ...float32 })).toEqual({
    file: "this 32-bit float file",
    clipped: "1,204 samples clipped",
  });
  expect(clipNote({ playback_kind: "preview_24bit", playback_clipped_samples: 1, ...float32 })?.clipped).toBe("1 sample clipped");
  expect(clipNote({ playback_kind: "preview_24bit", playback_clipped_samples: 2_500_000 })).toEqual({
    file: "this file", // saved before the format was stored
    clipped: "2,500,000 samples clipped",
  });
  expect(clipNote({ playback_kind: "preview_24bit", playback_clipped_samples: 0 })).toBeNull();
  expect(clipNote({ playback_kind: "preview_24bit", playback_clipped_samples: null })).toBeNull();
  expect(clipNote({ playback_kind: "preview_24bit" })).toBeNull();
  expect(clipNote({ playback_kind: "preview_24bit", playback_clipped_samples: -3 })).toBeNull();
  expect(clipNote({ playback_kind: "preview_24bit", playback_clipped_samples: 1.5 })).toBeNull();
  // A lossless copy never clips; a stray count on one is ignored.
  expect(clipNote({ playback_kind: "lossless", playback_clipped_samples: 5 })).toBeNull();
  expect(clipNote({ playback_kind: null, playback_clipped_samples: 5 })).toBeNull();
});

test("a client on a Preview project sees the preview's tag, quiet (#427)", () => {
  expect(PREVIEW_LABEL).toMatchObject({ tag: "Preview 192k", strong: false });
  expect(PREVIEW_LABEL.text).not.toMatch(/copy/);
});
