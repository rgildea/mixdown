// Browser-only: makes a version's preview copy (#455, ADR 0025). Decodes the mix here (decodeAudioData runs off the main
// thread in every browser, but only exists outside Workers) at the copy's rate, folds anything wider than stereo down to
// stereo, then hands the samples to preview-copy.worker.ts to encode.
import "client-only";
import type { PreviewMessage, PreviewRequest } from "./preview-copy.worker";
import { previewChannels, previewFits, previewSampleRate } from "./preview-copy";
import { secondsLeft } from "./playback-copy";
import type { PreviewCodec } from "./version-rules";

export type PreviewProgress = { fraction: number; secondsLeft: number | null };
export type PreviewResult =
  | { ok: true; blob: Blob; size: number; sha256: string; codec: PreviewCodec }
  | { ok: false; error: string };

const FAILED = "Couldn't make the preview copy in this browser.";
const UNSUPPORTED = "This browser can't make preview copies yet. Try Chrome or Safari.";
const TOO_LONG = "This mix is too long for the browser to make a preview copy.";

async function decode(source: Blob, sourceRate: number | null): Promise<AudioBuffer> {
  const rate = previewSampleRate(sourceRate);
  const buffer = await new OfflineAudioContext(1, 1, rate).decodeAudioData(await source.arrayBuffer());
  if (buffer.numberOfChannels <= 2) return buffer;
  // 5.1 and wider: the browser's own speaker downmix to stereo.
  const ctx = new OfflineAudioContext(2, buffer.length, rate);
  const node = ctx.createBufferSource();
  node.buffer = buffer;
  node.connect(ctx.destination);
  node.start();
  return ctx.startRendering();
}

/**
 * Starts making the copy of `source` (the original, or an AIFF's FLAC copy), whose header said `sourceRate` and
 * `durationMs` (null when unknown). `cancel` stops it; the result then never settles.
 */
export function startPreviewCopy(
  source: Blob,
  { sourceRate, durationMs, channels }: { sourceRate: number | null; durationMs: number | null; channels: number | null },
  onProgress: (p: PreviewProgress) => void,
): { result: Promise<PreviewResult>; cancel: () => void } {
  let worker: Worker | null = null;
  let cancelled = false;
  const started = performance.now();
  const result = (async (): Promise<PreviewResult> => {
    if (!previewFits(durationMs, channels, previewSampleRate(sourceRate))) return { ok: false, error: TOO_LONG };
    let buffer: AudioBuffer;
    try {
      buffer = await decode(source, sourceRate);
    } catch (e) {
      console.warn("couldn't decode the mix for its preview copy", e);
      return { ok: false, error: FAILED };
    }
    if (cancelled) return new Promise<PreviewResult>(() => {});
    const n = previewChannels(buffer.numberOfChannels);
    const samples = Array.from({ length: n }, (_, i) => buffer.getChannelData(i).slice());
    try {
      worker = new Worker(new URL("./preview-copy.worker.ts", import.meta.url), { type: "module" });
    } catch (e) {
      console.warn("couldn't start the preview copy worker", e);
      return { ok: false, error: FAILED };
    }
    const w = worker;
    return new Promise<PreviewResult>((resolve) => {
      w.onmessage = ({ data }: MessageEvent<PreviewMessage>) => {
        if (data.type === "progress") {
          onProgress({ fraction: data.fraction, secondsLeft: secondsLeft(data.fraction, (performance.now() - started) / 1000) });
          return;
        }
        w.terminate();
        if (data.ok) resolve({ ok: true, blob: data.blob, size: data.size, sha256: data.sha256, codec: data.codec });
        else resolve({ ok: false, error: data.reason === "unsupported" ? UNSUPPORTED : FAILED });
      };
      w.onerror = (e) => {
        console.warn("preview copy worker failed", e);
        w.terminate();
        resolve({ ok: false, error: FAILED });
      };
      w.postMessage({ channels: samples, sampleRate: buffer.sampleRate } satisfies PreviewRequest, samples.map((s) => s.buffer));
    });
  })();
  return {
    result,
    cancel: () => {
      cancelled = true;
      worker?.terminate();
    },
  };
}
