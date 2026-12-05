// The preview copy's Worker (#455, ADR 0025): encodes the decoded mix off the main thread, so the page stays
// responsive. AAC-LC at 192 kbit/s with the browser's own WebCodecs `AudioEncoder`, muxed into MP4 by preview-copy.ts;
// MP3 at 192 kbit/s where AAC can't be encoded (Firefox, Chrome on Linux), with the LAME encoder in its own module.
// Loaded by preview-copy-client.ts, which decodes the file (decodeAudioData isn't available in a Worker).
import { AAC_FRAME, delayProbe, measureDelay, muxAacMp4, PREVIEW_BITRATE } from "./preview-copy";
import { Sha256 } from "./sha256";
import type { PreviewCodec } from "./version-rules";

export type PreviewRequest = { channels: Float32Array[]; sampleRate: number };
export type PreviewMessage =
  | { type: "progress"; fraction: number }
  | { type: "done"; ok: true; blob: Blob; size: number; sha256: string; codec: PreviewCodec }
  | { type: "done"; ok: false; reason: "unsupported" | "error" };

const scope = self as unknown as {
  postMessage(m: PreviewMessage): void;
  onmessage: ((e: MessageEvent<PreviewRequest>) => void) | null;
};

/** Samples per AudioData handed to the encoder: 1 s at 48 kHz, in whole AAC frames. */
const SLICE = AAC_FRAME * 47;

const aacConfig = (sampleRate: number, numberOfChannels: number): AudioEncoderConfig => ({
  codec: "mp4a.40.2",
  sampleRate,
  numberOfChannels,
  bitrate: PREVIEW_BITRATE,
  bitrateMode: "constant",
});

async function canEncodeAac(sampleRate: number, channels: number): Promise<boolean> {
  if (typeof AudioEncoder === "undefined" || typeof AudioDecoder === "undefined") return false;
  try {
    return (await AudioEncoder.isConfigSupported(aacConfig(sampleRate, channels))).supported === true;
  } catch {
    return false;
  }
}

/** Encodes planar samples to AAC frames; `description` is the AudioSpecificConfig the decoder needs. */
async function encodeAac(channels: Float32Array[], sampleRate: number, onProgress: (f: number) => void) {
  const frames: Uint8Array[] = [];
  let description: Uint8Array | null = null;
  let failed: unknown = null;
  const encoder = new AudioEncoder({
    output: (chunk, meta) => {
      const b = new Uint8Array(chunk.byteLength);
      chunk.copyTo(b);
      frames.push(b);
      const d = meta?.decoderConfig?.description;
      if (d && !description) description = d instanceof ArrayBuffer ? new Uint8Array(d.slice(0)) : new Uint8Array((d as ArrayBufferView).buffer.slice(0));
    },
    error: (e) => (failed = e),
  });
  encoder.configure(aacConfig(sampleRate, channels.length));
  const length = channels[0].length;
  for (let at = 0; at < length; at += SLICE) {
    if (failed) throw failed;
    const n = Math.min(SLICE, length - at);
    const data = new Float32Array(n * channels.length);
    channels.forEach((c, i) => data.set(c.subarray(at, at + n), i * n));
    const audio = new AudioData({
      format: "f32-planar",
      sampleRate,
      numberOfFrames: n,
      numberOfChannels: channels.length,
      timestamp: Math.round((at / sampleRate) * 1e6),
      data,
    });
    encoder.encode(audio);
    audio.close();
    // Backpressure: don't queue the whole mix in the encoder at once.
    while (encoder.encodeQueueSize > 4) await new Promise((r) => setTimeout(r, 0));
    onProgress(Math.min(1, (at + n) / length));
  }
  await encoder.flush();
  encoder.close();
  if (failed) throw failed;
  if (!description) throw new Error("the AAC encoder gave no decoder config");
  return { frames, description: description as Uint8Array };
}

/** Decodes AAC frames back to channel 0's samples, untrimmed: the priming is still there. */
async function decodeAac(frames: Uint8Array[], description: Uint8Array, sampleRate: number, channels: number) {
  const out: Float32Array[] = [];
  let failed: unknown = null;
  const decoder = new AudioDecoder({
    output: (audio) => {
      const c = new Float32Array(audio.numberOfFrames);
      audio.copyTo(c, { planeIndex: 0, format: "f32-planar" });
      out.push(c);
      audio.close();
    },
    error: (e) => (failed = e),
  });
  decoder.configure({ codec: "mp4a.40.2", sampleRate, numberOfChannels: channels, description });
  frames.forEach((f, i) =>
    decoder.decode(new EncodedAudioChunk({ type: "key", timestamp: Math.round(((i * AAC_FRAME) / sampleRate) * 1e6), data: f })),
  );
  await decoder.flush();
  decoder.close();
  if (failed) throw failed;
  const all = new Float32Array(out.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of out) {
    all.set(c, at);
    at += c.length;
  }
  return all;
}

/**
 * This browser's AAC priming, in samples: a fixed burst is encoded with the same settings and decoded back, and the
 * lag where it lines up is the delay the edit list skips. Measured, not assumed: encoders differ (Apple's adds 2112).
 */
async function aacPriming(sampleRate: number, channels: number): Promise<number> {
  const probe = delayProbe(sampleRate);
  const { frames, description } = await encodeAac(Array.from({ length: channels }, () => probe), sampleRate, () => {});
  return measureDelay(probe, await decodeAac(frames, description, sampleRate, channels));
}

async function hash(parts: Uint8Array[]) {
  const h = new Sha256();
  parts.forEach((p) => h.update(p));
  return h.digestHex();
}

scope.onmessage = async ({ data }) => {
  try {
    const { channels, sampleRate } = data;
    let parts: Uint8Array[];
    let codec: PreviewCodec;
    if (await canEncodeAac(sampleRate, channels.length)) {
      const priming = await aacPriming(sampleRate, channels.length);
      const { frames, description } = await encodeAac(channels, sampleRate, (fraction) => scope.postMessage({ type: "progress", fraction }));
      parts = muxAacMp4({ sampleRate, channels: channels.length, config: description, frames, priming, samples: channels[0].length });
      codec = "aac";
    } else {
      const { encodeMp3 } = await import("./preview-mp3");
      const mp3 = await encodeMp3(channels, sampleRate, (fraction) => scope.postMessage({ type: "progress", fraction }));
      if (!mp3) return scope.postMessage({ type: "done", ok: false, reason: "unsupported" });
      parts = mp3;
      codec = "mp3";
    }
    const blob = new Blob(parts as BlobPart[], { type: codec === "aac" ? "audio/mp4" : "audio/mpeg" });
    scope.postMessage({ type: "done", ok: true, blob, size: blob.size, sha256: await hash(parts), codec });
  } catch (e) {
    console.warn("couldn't make the preview copy", e);
    scope.postMessage({ type: "done", ok: false, reason: "error" });
  }
};
