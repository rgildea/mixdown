// Reads a picked file's own format from its header (#505, ADR 0010 "File info"): sample rate, channels, and the bit
// depth (WAV, AIFF, FLAC) or, for MP3, AAC and M4A, how many bytes of audio it holds (for the average bit rate, once
// the scan knows the length). The waveform scan can't supply these: it decodes FLAC, MP3, AAC and M4A at 44.1 kHz.
// Never throws: anything it can't read is left out, and the version shows "Not measured". Pure apart from the reader
// it's given, so unit/file-info.spec.ts feeds it byte buffers.
import { afterId3, ascii, boxes, byteBlob, soundEntries, type ByteReader } from "./audio-content";
import { chunks, readAiffFormat, readWavFormat, type Read } from "./pcm-format";
import type { UploadExt } from "./upload-rules";

export type HeaderInfo = {
  sampleRate?: number;
  channels?: number;
  sampleFormat?: "int" | "float";
  bits?: number;
  /** MP3, AAC, M4A: the audio's bytes, tags and artwork left out. */
  audioBytes?: number;
};

export async function readHeaderInfo(ext: UploadExt, file: ByteReader): Promise<HeaderInfo> {
  try {
    return (await READERS[ext](file)) ?? {};
  } catch (e) {
    console.warn("couldn't read the file's header", e);
    return {};
  }
}

const READERS: Record<UploadExt, (file: ByteReader) => Promise<HeaderInfo | null>> = {
  wav: async (file) => {
    // RIFF only: an RF64/BW64 WAV gets nothing (as the scan).
    const f = await readWavFormat(byteBlob(file));
    if (!f) return null;
    const bits = f.kind === "int" ? ((await wavValidBits(file)) ?? f.bytes * 8) : f.bytes * 8;
    return { sampleRate: f.sampleRate, channels: f.channels, sampleFormat: f.kind, bits };
  },
  aiff: readAiff,
  aif: readAiff,
  flac: async (file) => {
    // fLaC, then STREAMINFO (4-byte block header): min/max block size (2+2), min/max frame size (3+3), then 20 bits of
    // sample rate, 3 of channels − 1, 5 of bits per sample − 1.
    const b = await file.read(0, 22);
    if (b.length < 22 || ascii(b, 0) !== "fLaC" || (b[4] & 0x7f) !== 0) return null;
    const sampleRate = (b[18] << 12) | (b[19] << 4) | (b[20] >> 4);
    const channels = ((b[20] >> 1) & 7) + 1;
    const bits = (((b[20] & 1) << 4) | (b[21] >> 4)) + 1;
    return { sampleRate: sampleRate || undefined, channels, sampleFormat: "int", bits };
  },
  mp3: readMp3,
  aac: readAdts,
  m4a: readM4a,
};

/**
 * A WAVE_FORMAT_EXTENSIBLE fmt chunk's valid bits per sample (e.g. 24 in 32-bit slots), when it states fewer than the
 * container; else null. The container size is what the samples are read with, the valid bits what the file holds.
 */
async function wavValidBits(file: ByteReader): Promise<number | null> {
  const read: Read = async (start, length) => {
    const b = await file.read(start, length);
    return new DataView(b.buffer, b.byteOffset, b.byteLength);
  };
  for await (const { id, body } of chunks(read, 12, file.size, true)) {
    if (id !== "fmt ") continue;
    const f = await read(body, 20);
    // format tag 0xFFFE, cbSize (offset 16) at least 22, then wValidBitsPerSample at 18.
    if (f.byteLength < 20 || f.getUint16(0, true) !== 0xfffe || f.getUint16(16, true) < 22) return null;
    const valid = f.getUint16(18, true);
    return valid > 0 && valid < f.getUint16(14, true) ? valid : null;
  }
  return null;
}

async function readAiff(file: ByteReader): Promise<HeaderInfo | null> {
  const read = await readAiffFormat(byteBlob(file));
  if (!read.ok) return null;
  const f = read.format;
  return { sampleRate: Math.round(f.sampleRate), channels: f.channels, sampleFormat: f.kind, bits: f.bits };
}

// ---------- MP3 ----------

const MPEG1_RATES = [44100, 48000, 32000];
// Bit rates (kbps) by index (ISO 11172-3, 13818-3): [MPEG-1, MPEG-2/2.5] for each layer.
const KBPS: Record<1 | 2 | 3, [number[], number[]]> = {
  3: [
    [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
    [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  ], // layer I
  2: [
    [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
    [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  ], // layer II
  1: [
    [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
    [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  ], // layer III
};

type MpegFrame = { sampleRate: number; channels: number; length: number | null };

/** An MPEG audio frame header at `at`, or null. `length` is where the next frame starts (null for "free" bit rate). */
export function mpegFrame(b: Uint8Array, at: number): MpegFrame | null {
  if (at + 4 > b.length || b[at] !== 0xff || (b[at + 1] & 0xe0) !== 0xe0) return null;
  const version = (b[at + 1] >> 3) & 3; // 3 MPEG-1, 2 MPEG-2, 0 MPEG-2.5, 1 reserved
  const layer = (b[at + 1] >> 1) & 3; // 1 layer III, 2 layer II, 3 layer I, 0 reserved
  const rateIndex = (b[at + 2] >> 2) & 3;
  const bitIndex = b[at + 2] >> 4;
  if (version === 1 || layer === 0 || rateIndex === 3 || bitIndex === 15) return null;
  const mpeg1 = version === 3;
  const sampleRate = MPEG1_RATES[rateIndex] / (mpeg1 ? 1 : version === 2 ? 2 : 4);
  const channels = b[at + 3] >> 6 === 3 ? 1 : 2;
  const kbps = KBPS[layer as 1 | 2 | 3][mpeg1 ? 0 : 1][bitIndex];
  const padding = (b[at + 2] >> 1) & 1;
  const length =
    kbps === 0
      ? null
      : layer === 3
        ? (Math.floor((12 * kbps * 1000) / sampleRate) + padding) * 4
        : Math.floor(((layer === 1 && !mpeg1 ? 72 : 144) * kbps * 1000) / sampleRate) + padding;
  return { sampleRate, channels, length };
}

/** How far past the ID3v2 tag to look for the first frame (some files pad with zeros). */
const SYNC_SEARCH = 64 * 1024;

async function readMp3(file: ByteReader): Promise<HeaderInfo | null> {
  const start = await afterId3(file);
  const b = await file.read(start, SYNC_SEARCH + 4096);
  for (let i = 0; i + 4 <= Math.min(b.length, SYNC_SEARCH); i++) {
    const f = mpegFrame(b, i);
    if (!f) continue;
    // A frame must be followed by another, so a stray 0xFF in padding isn't taken for one.
    if (f.length !== null && i + f.length + 4 <= b.length && !mpegFrame(b, i + f.length)) continue;
    return { sampleRate: f.sampleRate, channels: f.channels, audioBytes: await audioBytesAfter(file, start + i) };
  }
  return null;
}

/** The file's bytes from `start` to the end, less an ID3v1 tag ("TAG", 128 bytes) and an APEv2 tag before it. */
async function audioBytesAfter(file: ByteReader, start: number): Promise<number | undefined> {
  let end = file.size;
  if (end - 128 >= start && ascii(await file.read(end - 128, 3), 0, 3) === "TAG") end -= 128;
  if (end - 32 >= start) {
    const footer = await file.read(end - 32, 32);
    if (ascii(footer, 0, 8) === "APETAGEX") {
      const v = new DataView(footer.buffer, footer.byteOffset, footer.byteLength);
      const size = v.getUint32(12, true); // footer and items, not the header
      const hasHeader = (v.getUint32(20, true) & 0x80000000) !== 0;
      end -= size + (hasHeader ? 32 : 0);
    }
  }
  return end > start ? end - start : undefined;
}

// ---------- AAC (ADTS) ----------

/** The sampling-frequency index's rates (ISO 14496-3); 13 and 14 are reserved, 15 is "explicit". */
const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

/**
 * HE-AAC plays at twice the rate its core states. When nothing says SBR is present (ADTS, or an AudioSpecificConfig
 * without the explicit extension), a core rate of 24 kHz or below may be half the real one, so it's left out rather
 * than shown wrong (ADR 0010 "File info"). LC files at those rates are rare in mix deliveries.
 */
const HE_AAC_MAX_CORE = 24000;
const unambiguous = (rate: number | undefined) => (rate !== undefined && rate > HE_AAC_MAX_CORE ? rate : undefined);

/** 1–6 as numbered, 7 is 7.1 (8 channels); 0 means "in the stream" (unknown). */
const aacChannels = (config: number) => (config === 0 ? undefined : config === 7 ? 8 : config <= 6 ? config : undefined);

/**
 * HE-AAC v2 (parametric stereo) codes a mono core and plays in stereo. Object type 29 says so; otherwise a mono
 * config at a core rate that may be HE-AAC (24 kHz or below, or HE-AAC signalled implicitly) may be stereo, so it's
 * left out rather than shown as Mono.
 */
const psChannels = (channels: number | undefined, type: number, core: number) =>
  channels !== 1 ? channels : type === 29 ? 2 : type === 5 || core <= HE_AAC_MAX_CORE ? undefined : 1;

async function readAdts(file: ByteReader): Promise<HeaderInfo | null> {
  const start = await afterId3(file);
  const b = await file.read(start, 7);
  if (b.length < 7 || b[0] !== 0xff || (b[1] & 0xf6) !== 0xf0) return null;
  // ADTS can't signal HE-AAC, whose output rate is twice the rate here: a low rate may be half the real one.
  const core = AAC_RATES[(b[2] >> 2) & 15] ?? 0;
  const sampleRate = unambiguous(core || undefined);
  const channels = psChannels(aacChannels(((b[2] & 1) << 2) | (b[3] >> 6)), 2, core);
  return { sampleRate, channels, audioBytes: await audioBytesAfter(file, start) };
}

// ---------- M4A ----------

async function readM4a(file: ByteReader): Promise<HeaderInfo | null> {
  const entry = (await soundEntries(file))?.find((e) => e.type === "mp4a");
  if (!entry) return null;
  // AudioSampleEntry: reserved (6), data reference index (2), version (2), revision (2), vendor (4), channel count (2),
  // sample size (2), compression id (2), packet size (2), sample rate 16.16 (4): 28 bytes, then child boxes (esds).
  const b = await file.read(entry.body, 28);
  if (b.length < 28) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const version = v.getUint16(8);
  // A v2 description puts placeholders (3 channels, rate 1.0) here; its esds says the real values.
  let sampleRate: number | undefined = version === 2 ? undefined : v.getUint16(24) || undefined;
  let channels: number | undefined = version === 2 ? undefined : v.getUint16(16) || undefined;
  // QuickTime sound description v1 adds 16 bytes, v2 adds 36, before the child boxes.
  const childStart = entry.body + 28 + (version === 1 ? 16 : version === 2 ? 36 : 0);
  const esds = (await boxes(file, childStart, entry.end)).find((x) => x.type === "esds");
  const asc = esds ? await audioSpecificConfig(file, esds.body, esds.end) : null;
  if (asc === "unreadable" || asc === null) sampleRate = unambiguous(sampleRate); // SBR unknown: only a rate it can't halve
  else {
    sampleRate = asc.sampleRate;
    // The ASC decides when it can. When it can't (a mono core that may be HE-AAC v2), the sample entry's count is
    // believed only if it isn't 1: a 1 there may be that same core.
    channels = asc.channels ?? (channels === 1 ? undefined : channels);
  }
  const mdat = (await boxes(file, 0, file.size)).filter((x) => x.type === "mdat");
  const audioBytes = mdat.reduce((n, x) => n + (x.end - x.body), 0) || undefined;
  return { sampleRate, channels, audioBytes };
}

/**
 * The AudioSpecificConfig in an esds box (ISO 14496-1 descriptors, 14496-3 §1.6.2.1): the output sample rate (twice
 * the core rate for HE-AAC, object types 5 and 29) and channels. "unreadable" when the descriptors don't parse.
 */
export async function audioSpecificConfig(
  file: ByteReader,
  start: number,
  end: number,
): Promise<{ sampleRate: number | undefined; channels: number | undefined } | "unreadable"> {
  const b = await file.read(start, Math.min(end - start, 256));
  let at = 4; // version and flags
  const descriptor = (tag: number): number | null => {
    if (b[at] !== tag) return null;
    at++;
    let len = 0;
    for (let i = 0; i < 4 && at < b.length; i++) {
      const byte = b[at++];
      len = (len << 7) | (byte & 0x7f);
      if (!(byte & 0x80)) return len;
    }
    return null;
  };
  if (descriptor(0x03) === null) return "unreadable";
  const flags = b[at + 2];
  at += 3; // ES_ID (2), flags (1)
  if (flags & 0x80) at += 2; // dependsOn_ES_ID
  if (flags & 0x40) at += 1 + (b[at] ?? 0); // URL
  if (flags & 0x20) at += 2; // OCR_ES_Id
  if (descriptor(0x04) === null) return "unreadable";
  at += 13; // objectTypeIndication, streamType, bufferSize (3), maxBitrate (4), avgBitrate (4)
  const len = descriptor(0x05);
  if (len === null || len < 2 || at + len > b.length) return "unreadable";

  let bit = at * 8;
  const take = (n: number) => {
    let x = 0;
    for (let i = 0; i < n; i++, bit++) x = (x << 1) | ((b[bit >> 3] >> (7 - (bit & 7))) & 1);
    return x;
  };
  const objectType = () => {
    const t = take(5);
    return t === 31 ? 32 + take(6) : t;
  };
  const rate = () => {
    const i = take(4);
    return i === 15 ? take(24) : AAC_RATES[i];
  };
  const type = objectType();
  const core = rate();
  const config = aacChannels(take(4));
  if (!core) return "unreadable";
  const channels = psChannels(config, type, core);
  // Explicit SBR: the extension rate is the output rate. Otherwise a low core rate may be implicit HE-AAC.
  const sampleRate = type === 5 || type === 29 ? rate() || undefined : unambiguous(core);
  return { sampleRate, channels };
}
