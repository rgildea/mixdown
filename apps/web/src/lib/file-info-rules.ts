// A version's file info (#505, ADR 0010 "File info"): format, sample rate, bit depth or average bit rate, and channels.
// Read from the file's header by the engineer's browser at upload (file-info.ts), checked here by finishUpload, and
// worded here for the Stats panel and, on one line, wherever a delivery lists its files (#946) or a dropped file is listed before it uploads (#566). The database enforces the same bounds with CHECK constraints. Pure, so
// unit/file-info-rules.spec.ts covers every edge.
import { aiffDepthName } from "./audio-content";

export const SAMPLE_RATE_MIN = 8000;
export const SAMPLE_RATE_MAX = 768000;
export const CHANNELS_MAX = 32;
export const BIT_RATE_MIN = 8;
export const BIT_RATE_MAX = 3200;

/** Formats whose header states a bit depth: stored in `source_sample_format` / `source_bits`. */
export const LOSSLESS_TYPES = ["audio/wav", "audio/aiff", "audio/flac"] as const;
/** Formats with no bit depth: they get an average bit rate instead. */
export const LOSSY_TYPES = ["audio/mpeg", "audio/aac", "audio/mp4"] as const;

const isLossless = (mime: string) => (LOSSLESS_TYPES as readonly string[]).includes(mime);
const isLossy = (mime: string) => (LOSSY_TYPES as readonly string[]).includes(mime);

/** What the browser sends with finishUpload. Every field is optional: a header it couldn't read sends none. */
export type FileInfo = {
  sampleRate?: number;
  channels?: number;
  /** WAV, AIFF, FLAC only. Both or neither. */
  sampleFormat?: "int" | "float";
  bits?: number;
  /** MP3, AAC, M4A only. */
  bitRateKbps?: number;
};

const int = (v: unknown, min: number, max: number) =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max ? v : undefined;

/** A sample format and depth the database accepts: integer 1…32 bits, float 32 or 64. */
export function checkDepth(sampleFormat: unknown, bits: unknown): { sampleFormat: "int" | "float"; bits: number } | undefined {
  if (sampleFormat === "int" && int(bits, 1, 32) !== undefined) return { sampleFormat, bits: bits as number };
  if (sampleFormat === "float" && (bits === 32 || bits === 64)) return { sampleFormat, bits };
  return undefined;
}

/**
 * Validates untrusted file info (a Server Action argument) for a file of this stored type. Each field is checked on
 * its own and dropped when off, never failing the upload (as the waveform is). Depth only for lossless types, bit rate
 * only for lossy ones, so a payload the CHECKs would refuse never reaches the insert.
 */
export function checkFileInfo(input: unknown, mime: string): FileInfo {
  if (typeof input !== "object" || input === null) return {};
  const v = input as Record<string, unknown>;
  const out: FileInfo = {};
  const rate = int(v.sampleRate, SAMPLE_RATE_MIN, SAMPLE_RATE_MAX);
  if (rate !== undefined) out.sampleRate = rate;
  const channels = int(v.channels, 1, CHANNELS_MAX);
  if (channels !== undefined) out.channels = channels;
  if (isLossless(mime)) {
    const depth = checkDepth(v.sampleFormat, v.bits);
    if (depth) Object.assign(out, depth);
  }
  if (isLossy(mime)) {
    const kbps = int(v.bitRateKbps, BIT_RATE_MIN, BIT_RATE_MAX);
    if (kbps !== undefined) out.bitRateKbps = kbps;
  }
  return out;
}

/** The audio's average bit rate in whole kbps (bits per millisecond), or undefined when it can't be worked out. */
export function averageKbps(audioBytes: number | null | undefined, durationMs: number | null | undefined): number | undefined {
  if (!audioBytes || !durationMs || audioBytes <= 0 || durationMs <= 0) return undefined;
  const kbps = Math.round((audioBytes * 8) / durationMs);
  return kbps >= BIT_RATE_MIN && kbps <= BIT_RATE_MAX ? kbps : undefined;
}

/** "44.1 kHz", "48 kHz", "88.2 kHz", "22.05 kHz": kHz as engineers say it, no trailing zeros. */
export function formatSampleRate(hz: number): string {
  return `${Number((hz / 1000).toFixed(3))} kHz`;
}

/** "Mono", "Stereo", "6 (5.1)", "8 (7.1)", "4". */
export function formatChannels(n: number): string {
  if (n === 1) return "Mono";
  if (n === 2) return "Stereo";
  if (n === 6) return "6 (5.1)";
  if (n === 8) return "8 (7.1)";
  return String(n);
}

const FORMAT_LABEL: Record<string, string> = {
  "audio/wav": "WAV",
  "audio/aiff": "AIFF",
  "audio/flac": "FLAC",
  "audio/mpeg": "MP3",
  "audio/aac": "AAC",
  "audio/mp4": "M4A (AAC)",
};

/** The columns the Stats panel and the delivery lists read. */
export type StoredFileInfo = {
  mime_type: string;
  sample_rate: number | null;
  channels: number | null;
  source_sample_format: string | null;
  source_bits: number | null;
  bit_rate_kbps: number | null;
};

export type FileInfoRow = {
  key: "format" | "sample-rate" | "bit-depth" | "bit-rate" | "channels";
  label: string;
  /** Faint text after the label ("average"), or null. */
  measure: string | null;
  /** The value, or null for "Not measured". */
  value: string | null;
};

/**
 * The FILE group's rows (#505 mockup A): Format, Sample rate, Bit depth (lossless) or Bit rate (lossy), Channels. Null
 * for a type we don't know (no group rather than a wrong one). A value the header didn't give is null ("Not measured").
 */
export function fileInfoRows(v: StoredFileInfo): FileInfoRow[] | null {
  const format = FORMAT_LABEL[v.mime_type];
  if (!format) return null;
  const depth = checkDepth(v.source_sample_format, v.source_bits);
  return [
    { key: "format", label: "Format", measure: null, value: format },
    { key: "sample-rate", label: "Sample rate", measure: null, value: v.sample_rate ? formatSampleRate(v.sample_rate) : null },
    isLossy(v.mime_type)
      ? { key: "bit-rate", label: "Bit rate", measure: "average", value: v.bit_rate_kbps ? `${v.bit_rate_kbps} kbps` : null }
      : { key: "bit-depth", label: "Bit depth", measure: null, value: depth ? aiffDepthName({ kind: depth.sampleFormat, bits: depth.bits }) : null },
    { key: "channels", label: "Channels", measure: null, value: v.channels ? formatChannels(v.channels) : null },
  ];
}

/**
 * The same values on one line, "WAV · 48 kHz · 24-bit · Stereo", for a file in a delivery (#946). A value the header didn't
 * give is left out; null for a type we don't know. With no label beside it, a bare channel count says what it counts.
 */
export function fileInfoLine(v: StoredFileInfo): string | null {
  const rows = fileInfoRows(v);
  if (!rows) return null;
  return rows
    .flatMap((r) => (r.value === null ? [] : [r.key === "channels" && v.channels! > 2 ? `${r.value} channels` : r.value]))
    .join(" · ");
}

/**
 * The same line for a file that hasn't uploaded yet, from its header (#566), with the values the upload will save.
 * No bit rate: that needs the scan at upload. Null when the header gave nothing, so an unread file shows no line.
 */
export function headerInfoLine(header: unknown, mime: string): string | null {
  const info = checkFileInfo(header, mime);
  if (Object.keys(info).length === 0) return null;
  return fileInfoLine({
    mime_type: mime,
    sample_rate: info.sampleRate ?? null,
    channels: info.channels ?? null,
    source_sample_format: info.sampleFormat ?? null,
    source_bits: info.bits ?? null,
    bit_rate_kbps: null,
  });
}

/**
 * Whether the FILE group needs its "weren't read" note: the sample rate or channel count is missing (uploaded before
 * #505, or a header that doesn't say). Format and depth/bit rate have their own reasons to be blank.
 */
export function fileDetailsUnread(rows: FileInfoRow[] | null): boolean {
  return rows !== null && rows.some((r) => (r.key === "sample-rate" || r.key === "channels") && r.value === null);
}
