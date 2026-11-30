// Browser-only: measure a mix's duration, waveform peaks, per-slice loudness (#65), integrated loudness and
// sample peak (#114) from the local file at upload (ADR 0010 and its loudness amendment).
// Never throws and never blocks the upload: anything we can't scan returns null, and the mix is
// stored without a waveform (the page then shows the plain player).
import { LoudnessMeter, toPeakDbfs } from "./loudness-rules";
import { MAX_DURATION_MS, PEAK_COUNT, type Waveform } from "./waveform-rules";
import { blobReader, headerChannels } from "./audio-content";
import { readAiffFormat, readWavFormat, toSamples, type PcmFormat } from "./pcm-format";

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
        ? await scanPcm(await readWavFormat(file), file)
        : ext === "aiff" || ext === "aif"
          ? await scanAiff(file)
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

/** AIFF and AIFF-C (#305): the same streamed scan as WAV, big-endian (or `sowt` little-endian) samples. */
async function scanAiff(file: File): Promise<Waveform | null> {
  const read = await readAiffFormat(file);
  return read.ok ? scanPcm(read.format, file) : null;
}

/** Reads the samples in 2 MB slices, yielding between them, so a 500 MB file never freezes the tab. */
async function scanPcm(fmt: PcmFormat | null, file: File): Promise<Waveform | null> {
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
