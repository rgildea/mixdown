// File info rules (#505, ADR 0010 "File info"): what finishUpload keeps, and how the Stats panel words it.
import { expect, test } from "@playwright/test";
import { averageKbps, checkDepth, checkFileInfo, fileDetailsUnread, fileInfoLine, fileInfoRows, formatChannels, formatSampleRate, headerInfoLine, type StoredFileInfo } from "../src/lib/file-info-rules";

test("checkFileInfo keeps depth only for lossless types and bit rate only for lossy ones", () => {
  const all = { sampleRate: 48000, channels: 2, sampleFormat: "int", bits: 24, bitRateKbps: 320 };
  expect(checkFileInfo(all, "audio/wav")).toEqual({ sampleRate: 48000, channels: 2, sampleFormat: "int", bits: 24 });
  expect(checkFileInfo(all, "audio/flac")).toEqual({ sampleRate: 48000, channels: 2, sampleFormat: "int", bits: 24 });
  expect(checkFileInfo(all, "audio/aiff")).toEqual({ sampleRate: 48000, channels: 2, sampleFormat: "int", bits: 24 });
  for (const mime of ["audio/mpeg", "audio/aac", "audio/mp4"]) {
    expect(checkFileInfo(all, mime)).toEqual({ sampleRate: 48000, channels: 2, bitRateKbps: 320 });
  }
  expect(checkFileInfo(all, "audio/ogg")).toEqual({ sampleRate: 48000, channels: 2 });
});

test("checkFileInfo drops each bad field on its own, never the rest", () => {
  expect(checkFileInfo(null, "audio/wav")).toEqual({});
  expect(checkFileInfo("x", "audio/wav")).toEqual({});
  expect(checkFileInfo({ sampleRate: 7999, channels: 2 }, "audio/wav")).toEqual({ channels: 2 });
  expect(checkFileInfo({ sampleRate: 768001, channels: 33 }, "audio/wav")).toEqual({});
  expect(checkFileInfo({ sampleRate: 44100.5, channels: 0 }, "audio/wav")).toEqual({});
  expect(checkFileInfo({ sampleRate: "44100", channels: NaN }, "audio/wav")).toEqual({});
  expect(checkFileInfo({ sampleRate: 768000, channels: 32 }, "audio/wav")).toEqual({ sampleRate: 768000, channels: 32 });
  expect(checkFileInfo({ sampleRate: 8000, channels: 1 }, "audio/wav")).toEqual({ sampleRate: 8000, channels: 1 });
  expect(checkFileInfo({ bitRateKbps: 7 }, "audio/mpeg")).toEqual({});
  expect(checkFileInfo({ bitRateKbps: 3201 }, "audio/mpeg")).toEqual({});
  expect(checkFileInfo({ bitRateKbps: 8 }, "audio/mpeg")).toEqual({ bitRateKbps: 8 });
  expect(checkFileInfo({ bitRateKbps: 3200 }, "audio/mpeg")).toEqual({ bitRateKbps: 3200 });
});

test("checkDepth: integer 1 to 32 bits, float 32 or 64, both or neither", () => {
  expect(checkDepth("int", 1)).toEqual({ sampleFormat: "int", bits: 1 });
  expect(checkDepth("int", 32)).toEqual({ sampleFormat: "int", bits: 32 });
  expect(checkDepth("int", 33)).toBeUndefined();
  expect(checkDepth("int", 0)).toBeUndefined();
  expect(checkDepth("int", 24.5)).toBeUndefined();
  expect(checkDepth("float", 32)).toEqual({ sampleFormat: "float", bits: 32 });
  expect(checkDepth("float", 64)).toEqual({ sampleFormat: "float", bits: 64 });
  expect(checkDepth("float", 24)).toBeUndefined();
  expect(checkDepth("double", 64)).toBeUndefined();
  expect(checkDepth("int", undefined)).toBeUndefined();
  expect(checkDepth(undefined, 24)).toBeUndefined();
});

test("averageKbps: bits per millisecond, rounded; nothing without both numbers or out of range", () => {
  expect(averageKbps(40_000, 1000)).toBe(320);
  expect(averageKbps(16_063, 1000)).toBe(129);
  expect(averageKbps(undefined, 1000)).toBeUndefined();
  expect(averageKbps(1000, null)).toBeUndefined();
  expect(averageKbps(0, 1000)).toBeUndefined();
  expect(averageKbps(1, 1000)).toBeUndefined(); // under 8 kbps
  expect(averageKbps(1_000_000, 1000)).toBeUndefined(); // over 3200 kbps
});

test("sample rates in kHz, as engineers say them", () => {
  expect(formatSampleRate(44100)).toBe("44.1 kHz");
  expect(formatSampleRate(48000)).toBe("48 kHz");
  expect(formatSampleRate(88200)).toBe("88.2 kHz");
  expect(formatSampleRate(176400)).toBe("176.4 kHz");
  expect(formatSampleRate(22050)).toBe("22.05 kHz");
  expect(formatSampleRate(11025)).toBe("11.025 kHz");
  expect(formatSampleRate(8000)).toBe("8 kHz");
});

test("channels: Mono, Stereo, layouts for 6 and 8, else the number", () => {
  expect(formatChannels(1)).toBe("Mono");
  expect(formatChannels(2)).toBe("Stereo");
  expect(formatChannels(3)).toBe("3");
  expect(formatChannels(6)).toBe("6 (5.1)");
  expect(formatChannels(8)).toBe("8 (7.1)");
  expect(formatChannels(16)).toBe("16");
});

const stored = (v: Partial<StoredFileInfo>): StoredFileInfo => ({
  mime_type: "audio/wav",
  sample_rate: null,
  channels: null,
  source_sample_format: null,
  source_bits: null,
  bit_rate_kbps: null,
  ...v,
});
const values = (v: Partial<StoredFileInfo>) => fileInfoRows(stored(v))?.map((r) => [r.label, r.measure, r.value]);

test("the FILE group: depth for lossless, average bit rate for lossy, Not measured for gaps", () => {
  expect(values({ sample_rate: 48000, channels: 2, source_sample_format: "int", source_bits: 24 })).toEqual([
    ["Format", null, "WAV"],
    ["Sample rate", null, "48 kHz"],
    ["Bit depth", null, "24-bit"],
    ["Channels", null, "Stereo"],
  ]);
  expect(values({ mime_type: "audio/aiff", sample_rate: 96000, channels: 2, source_sample_format: "float", source_bits: 32 })?.[2]).toEqual([
    "Bit depth",
    null,
    "32-bit float",
  ]);
  expect(values({ mime_type: "audio/mpeg", sample_rate: 44100, channels: 2, bit_rate_kbps: 320 })).toEqual([
    ["Format", null, "MP3"],
    ["Sample rate", null, "44.1 kHz"],
    ["Bit rate", "average", "320 kbps"],
    ["Channels", null, "Stereo"],
  ]);
  expect(values({ mime_type: "audio/mp4" })?.[0]).toEqual(["Format", null, "M4A (AAC)"]);
  expect(values({ mime_type: "audio/aac", channels: 1 })?.map((r) => r[2])).toEqual(["AAC", null, null, "Mono"]);
  // Uploaded before #505: the format is still known from the stored type.
  expect(values({ mime_type: "audio/flac" })?.map((r) => r[2])).toEqual(["FLAC", null, null, null]);
  // A malformed stored depth isn't shown.
  expect(values({ source_sample_format: "float", source_bits: 16 })?.[2][2]).toBeNull();
  expect(fileInfoRows(stored({ mime_type: "audio/ogg" }))).toBeNull();
});

test("one line for a delivery's lists (#946): the same values, gaps left out", () => {
  const line = (v: Partial<StoredFileInfo>) => fileInfoLine(stored(v));
  const wav = { sample_rate: 48000, channels: 2, source_sample_format: "int", source_bits: 24 };
  expect(line(wav)).toBe("WAV · 48 kHz · 24-bit · Stereo");
  expect(line({ ...wav, source_sample_format: "float", source_bits: 32 })).toBe("WAV · 48 kHz · 32-bit float · Stereo");
  // Lossy: the bit rate, never a depth.
  expect(line({ mime_type: "audio/mpeg", sample_rate: 44100, channels: 1, bit_rate_kbps: 320 })).toBe("MP3 · 44.1 kHz · 320 kbps · Mono");
  // A gap leaves no stray separator, wherever it is.
  expect(line({ ...wav, sample_rate: null })).toBe("WAV · 24-bit · Stereo");
  expect(line({ ...wav, channels: null })).toBe("WAV · 48 kHz · 24-bit");
  expect(line({ mime_type: "audio/mp4" })).toBe("M4A (AAC)");
  // With no label beside it, a number of channels says so.
  expect(line({ ...wav, channels: 4 })).toBe("WAV · 48 kHz · 24-bit · 4 channels");
  expect(line({ ...wav, channels: 6 })).toBe("WAV · 48 kHz · 24-bit · 6 (5.1) channels");
  expect(line({ mime_type: "audio/ogg", sample_rate: 48000 })).toBeNull();
});

test("the line for a file not uploaded yet, from its header (#566)", () => {
  const wav = { sampleRate: 48000, channels: 2, sampleFormat: "int", bits: 24 };
  expect(headerInfoLine(wav, "audio/wav")).toBe("WAV · 48 kHz · 24-bit · Stereo");
  expect(headerInfoLine({ ...wav, sampleRate: 44100, bits: 16, channels: 1 }, "audio/aiff")).toBe("AIFF · 44.1 kHz · 16-bit · Mono");
  // Lossy: no depth, and no bit rate before the scan.
  expect(headerInfoLine({ sampleRate: 44100, channels: 2, audioBytes: 80000 }, "audio/mpeg")).toBe("MP3 · 44.1 kHz · Stereo");
  expect(headerInfoLine({ channels: 2 }, "audio/mp4")).toBe("M4A (AAC) · Stereo");
  // A value the upload would refuse to save is left out here too.
  expect(headerInfoLine({ ...wav, sampleRate: 1 }, "audio/wav")).toBe("WAV · 24-bit · Stereo");
  // Nothing read: no line, not a bare "WAV".
  expect(headerInfoLine({}, "audio/wav")).toBeNull();
  expect(headerInfoLine({ audioBytes: 80000 }, "audio/mpeg")).toBeNull();
});

test("the FILE group's \"weren't read\" note: only when the rate or channels is missing", () => {
  const rows = (v: Partial<StoredFileInfo>) => fileInfoRows(stored(v));
  expect(fileDetailsUnread(rows({ mime_type: "audio/wav", sample_rate: 48000, channels: 2, source_sample_format: "int", source_bits: 24 }))).toBe(false);
  // Lossy with no bit rate (no scan) but rate and channels read: no note.
  expect(fileDetailsUnread(rows({ mime_type: "audio/mpeg", sample_rate: 44100, channels: 2 }))).toBe(false);
  // An AIFF from before #505: depth known from its playback copy, rate and channels not.
  expect(fileDetailsUnread(rows({ mime_type: "audio/aiff", source_sample_format: "int", source_bits: 24 }))).toBe(true);
  // A header that doesn't say the channels (an ambiguous HE-AAC core).
  expect(fileDetailsUnread(rows({ mime_type: "audio/mp4", sample_rate: 48000 }))).toBe(true);
  expect(fileDetailsUnread(null)).toBe(false);
});
