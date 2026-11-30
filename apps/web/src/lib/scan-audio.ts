// Browser-only: measure a mix's duration, waveform peaks, per-slice loudness (#65), integrated loudness and
// sample peak (#114) from the local file at upload (ADR 0010 and its loudness amendment).
// Never throws and never blocks the upload: anything we can't scan returns null, and the mix is
// stored without a waveform (the page then shows the plain player).
import { LoudnessMeter, toPeakDbfs } from "./loudness-rules";
import { MAX_DURATION_MS, PEAK_COUNT, type Waveform } from "./waveform-rules";
import { blobReader, headerChannels } from "./audio-content";

/** 2 MB, not 4 MB, since the loudness filters roughly doubled the work per chunk (spike #73: 50–60 ms at 4 MB). */
const CHUNK_BYTES = 2 * 1024 * 1024;
/**
 * decodeAudioData holds the whole file as float32 PCM, resampled to 44.1 kHz, in every channel: about
 * 21 MB per minute of stereo, whatever the file's bitrate. So the cap is on the decoded size, estimated
 * from the duration the browser reads from the file's metadata and the channel count in its header (stereo if
 * it doesn't say): 300 MB is ~14 min of stereo, ~4.5 min of 5.1.
 * Longer files get no waveform rather than risk crashing the tab mid-upload. The byte cap per format is a
 * backstop: 14 min at 320 kbps is ~33 MB of MP3 or AAC, and ~14 min of 24/48 stereo FLAC is ~120–180 MB, so FLAC gets 200 MB (#24).
 * Server-side peaks would remove this limit (#63).
 */
const MAX_DECODED_BYTES = 300 * 1024 * 1024;
const MAX_DECODE_BYTES: Record<"mp3" | "aac" | "m4a" | "flac", number> = {
  mp3: 40 * 1024 * 1024,
  aac: 40 * 1024 * 1024,
  m4a: 40 * 1024 * 1024,
  flac: 200 * 1024 * 1024,
};
const DECODE_RATE = 44100;
/** Frames per slice of the decoded-audio peak loop, between yields (~1M samples, a few ms). */
const DECODED_SLICE_FRAMES = 1 << 19;

export async function scanAudio(file: File): Promise<Waveform | null> {
  try {
    const ext = file.name.split(".").pop()?.toLowerCase();
    const result =
      ext === "wav"
        ? await scanWav(file)
        : ext === "mp3" || ext === "aac" || ext === "m4a" || ext === "flac"
          ? await scanDecoded(file, MAX_DECODE_BYTES[ext], (await headerChannels(ext, blobReader(file))) ?? 2)
          : null;
    if (!result || result.durationMs < 1 || result.durationMs > MAX_DURATION_MS) return null;
    return result;
  } catch (e) {
    console.warn("couldn't scan the mix for a waveform", e);
    return null;
  }
}

export type WavFormat = { kind: "int" | "float"; bytes: number; channels: number; sampleRate: number; dataStart: number; dataBytes: number };

/**
 * Walks the RIFF chunks (fmt may be preceded by bext/LIST/JUNK chunks of any size) to find fmt and data.
 * Null for a header scanWav can't read; a data chunk shorter than one frame comes back as dataBytes 0 (scanWav
 * then refuses it). Exported for its unit tests (unit/read-wav-format.spec.ts, #125).
 */
export async function readWavFormat(file: Blob): Promise<WavFormat | null> {
  const read = async (start: number, length: number) =>
    new DataView(await file.slice(start, start + length).arrayBuffer());
  const tag = (v: DataView, at: number) => String.fromCharCode(v.getUint8(at), v.getUint8(at + 1), v.getUint8(at + 2), v.getUint8(at + 3));

  const riff = await read(0, 12);
  if (riff.byteLength < 12 || tag(riff, 0) !== "RIFF" || tag(riff, 8) !== "WAVE") return null;

  let fmt: Omit<WavFormat, "dataStart" | "dataBytes"> | null = null;
  for (let at = 12; at + 8 <= file.size; ) {
    const head = await read(at, 8);
    const id = tag(head, 0);
    const size = head.getUint32(4, true);
    const body = at + 8;
    if (id === "fmt ") {
      const f = await read(body, Math.min(size, 40));
      if (f.byteLength < 16) return null;
      let code = f.getUint16(0, true);
      const channels = f.getUint16(2, true);
      const sampleRate = f.getUint32(4, true);
      const blockAlign = f.getUint16(12, true);
      const bits = f.getUint16(14, true);
      // WAVE_FORMAT_EXTENSIBLE: the real format code is the first 2 bytes of the SubFormat GUID.
      if (code === 0xfffe && f.byteLength >= 26) code = f.getUint16(24, true);
      const kind = code === 1 ? "int" : code === 3 ? "float" : null;
      const bytes = bits / 8;
      const ok =
        kind !== null &&
        channels >= 1 &&
        sampleRate > 0 &&
        blockAlign === channels * bytes &&
        (kind === "int" ? [1, 2, 3, 4].includes(bytes) : [4, 8].includes(bytes));
      if (!ok) return null; // e.g. compressed (ADPCM) WAVs, or 12-bit samples padded oddly
      fmt = { kind, bytes, channels, sampleRate };
    } else if (id === "data") {
      if (!fmt) return null;
      // Streamed WAVs may record 0 or 0xFFFFFFFF as the size; trust the file length then.
      const available = file.size - body;
      const dataBytes = size === 0 || size > available ? available : size;
      return { ...fmt, dataStart: body, dataBytes: dataBytes - (dataBytes % (fmt.channels * fmt.bytes)) };
    }
    at = body + size + (size % 2); // chunks are padded to an even length
  }
  return null;
}

/** Reads the samples in 2 MB slices, yielding between them, so a 500 MB file never freezes the tab. */
async function scanWav(file: File): Promise<Waveform | null> {
  const fmt = await readWavFormat(file);
  if (!fmt) return null;
  const frameBytes = fmt.channels * fmt.bytes;
  const frames = fmt.dataBytes / frameBytes;
  if (frames < 1) return null;

  const meter = new LoudnessMeter(fmt.sampleRate, fmt.channels, frames, PEAK_COUNT);
  const buckets = meter.slices;
  const peaks = new Float32Array(buckets);
  const chunk = CHUNK_BYTES - (CHUNK_BYTES % frameBytes);
  const end = fmt.dataStart + fmt.dataBytes;
  let frame = 0;

  for (let at = fmt.dataStart; at < end; at += chunk) {
    const buf = await file.slice(at, Math.min(at + chunk, end)).arrayBuffer();
    const samples = toSamples(buf, fmt);
    const n = samples.length;
    for (let i = 0; i < n; i += fmt.channels, frame++) {
      let max = 0;
      let energy = 0;
      for (let c = 0; c < fmt.channels; c++) {
        const x = samples.get(i + c);
        const v = Math.abs(x);
        if (v > max) max = v;
        energy += meter.sample(c, x);
      }
      const b = Math.floor((frame * buckets) / frames);
      if (max > peaks[b]) peaks[b] = max;
      meter.add(b, frame, energy);
    }
    await new Promise((r) => setTimeout(r, 0));
  }
  return { durationMs: Math.round((frames / fmt.sampleRate) * 1000), ...measured(peaks, meter) };
}

/** Normalized (-1…1) sample reader over one chunk. Chunks are fresh ArrayBuffers, so typed arrays align. */
function toSamples(buf: ArrayBuffer, fmt: WavFormat): { length: number; get(i: number): number } {
  if (fmt.kind === "float") {
    const a = fmt.bytes === 4 ? new Float32Array(buf) : new Float64Array(buf);
    return { length: a.length, get: (i) => a[i] };
  }
  switch (fmt.bytes) {
    case 1: {
      const a = new Uint8Array(buf); // 8-bit WAV is unsigned
      return { length: a.length, get: (i) => (a[i] - 128) / 128 };
    }
    case 2: {
      const a = new Int16Array(buf);
      return { length: a.length, get: (i) => a[i] / 32768 };
    }
    case 3: {
      const a = new Uint8Array(buf);
      return {
        length: a.length / 3,
        get: (i) => {
          const o = i * 3;
          return ((a[o] | (a[o + 1] << 8) | (a[o + 2] << 16)) << 8 >> 8) / 8388608; // sign-extend 24 bits
        },
      };
    }
    default: {
      const a = new Int32Array(buf);
      return { length: a.length, get: (i) => a[i] / 2147483648 };
    }
  }
}

/**
 * MP3, AAC, M4A and FLAC: let the browser decode it (#24). A browser without the codec (Firefox on Linux without
 * system AAC) rejects the decode, and the mix is stored without a waveform.
 */
async function scanDecoded(file: File, maxBytes: number, headerChannelCount: number): Promise<Waveform | null> {
  if (file.size > maxBytes) return null;
  const seconds = await metadataDuration(file);
  if (seconds === null || decodedBytes(seconds, headerChannelCount) > MAX_DECODED_BYTES) return null;
  const ctx = new OfflineAudioContext(1, 1, DECODE_RATE);
  const audio = await ctx.decodeAudioData(await file.arrayBuffer());
  const frames = audio.length;
  if (frames < 1) return null;
  // Decoded at 44.1 kHz, so the K-weighting is derived for that rate, not the file's own.
  const meter = new LoudnessMeter(audio.sampleRate, audio.numberOfChannels, frames, PEAK_COUNT);
  const buckets = meter.slices;
  const peaks = new Float32Array(buckets);
  const channels = Array.from({ length: audio.numberOfChannels }, (_, c) => audio.getChannelData(c));
  for (let start = 0; start < frames; start += DECODED_SLICE_FRAMES) {
    const end = Math.min(start + DECODED_SLICE_FRAMES, frames);
    // Channel by channel: each channel's filter state is its own, and energy just sums into the slice.
    channels.forEach((data, c) => {
      for (let i = start; i < end; i++) {
        const x = data[i];
        const v = Math.abs(x);
        const b = Math.floor((i * buckets) / frames);
        if (v > peaks[b]) peaks[b] = v;
        meter.add(b, i, meter.sample(c, x));
      }
    });
    await new Promise((r) => setTimeout(r, 0)); // same as scanWav: never freeze the tab
  }
  return { durationMs: Math.round(audio.duration * 1000), ...measured(peaks, meter) };
}

/** What decodeAudioData holds: float32 samples at 44.1 kHz in every channel (at least 2, as MP3 can be). Exported for tests. */
export function decodedBytes(seconds: number, channels: number): number {
  return seconds * DECODE_RATE * Math.max(2, channels) * 4;
}

/** The duration an audio element reads from the file's headers, without decoding it. Null if unknown. */
function metadataDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    const done = (value: number | null) => {
      clearTimeout(timer);
      audio.removeAttribute("src");
      URL.revokeObjectURL(url);
      resolve(value);
    };
    const timer = setTimeout(() => done(null), 5000);
    audio.preload = "metadata";
    audio.onloadedmetadata = () => done(Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : null);
    audio.onerror = () => done(null);
    audio.src = url;
  });
}

/**
 * Peaks, per-slice loudness (#65), and the version's integrated loudness and sample peak (#114). The sample
 * peak is the largest raw slice peak, before clamping (float WAVs can exceed 0 dBFS); an Infinity sample
 * (a broken float WAV) is ignored rather than reported as +24 dBFS.
 */
function measured(peaks: Float32Array, meter: LoudnessMeter) {
  let top = 0;
  for (const p of peaks) if (p > top && p !== Infinity) top = p;
  return {
    peaks: finish(peaks),
    loudness: meter.finish(),
    integratedLufs: meter.integrated(),
    samplePeakDbfs: toPeakDbfs(top),
  };
}

/** Clamp (float WAVs and decoders can exceed 1.0 when clipping) and round to 3 decimals. */
function finish(peaks: Float32Array): number[] {
  return Array.from(peaks, (p) => Math.round(Math.min(1, p) * 1000) / 1000);
}
