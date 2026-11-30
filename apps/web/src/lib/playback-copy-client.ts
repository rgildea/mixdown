// Browser-only: runs the AIFF playback copy in its Worker (ADR 0021, #305) and reports progress and the time left.
import "client-only";
import type { CopyMessage, CopyRequest } from "./playback-copy.worker";
import { secondsLeft } from "./playback-copy";

export const COPY_FAILED = "This AIFF couldn't be prepared for playback. Export it as WAV or FLAC.";

export type CopyProgress = { fraction: number; secondsLeft: number | null };
export type CopyResult =
  | { ok: true; blob: Blob; size: number; sha256: string; md5: string; kind: "lossless" | "preview_24bit"; clipped: number }
  | { ok: false; error: string; retryable: boolean };

/** Starts making the copy. `cancel` stops the Worker (the result then never settles). */
export function startPlaybackCopy(file: Blob, onProgress: (p: CopyProgress) => void): { result: Promise<CopyResult>; cancel: () => void } {
  const worker = new Worker(new URL("./playback-copy.worker.ts", import.meta.url));
  const started = performance.now();
  const result = new Promise<CopyResult>((resolve) => {
    worker.onmessage = ({ data }: MessageEvent<CopyMessage>) => {
      if (data.type === "progress") {
        onProgress({ fraction: data.fraction, secondsLeft: secondsLeft(data.fraction, (performance.now() - started) / 1000) });
        return;
      }
      worker.terminate();
      if (data.ok) {
        resolve({ ok: true, blob: data.blob, size: data.size, sha256: data.sha256, md5: data.md5, kind: data.kind, clipped: data.clipped });
      } else if (data.reason === "error") {
        // The Worker or its WASM failed to load or ran out of memory: another try (or another browser) may work.
        resolve({ ok: false, error: "Couldn't prepare this AIFF for playback. Try again, or export it as WAV or FLAC.", retryable: true });
      } else {
        // The same file fails the same way (ADR 0021): no Try again.
        resolve({ ok: false, error: COPY_FAILED, retryable: false });
      }
    };
    worker.onerror = (e) => {
      console.warn("playback copy worker failed", e);
      worker.terminate();
      resolve({ ok: false, error: "Couldn't prepare this AIFF for playback. Try again, or export it as WAV or FLAC.", retryable: true });
    };
  });
  worker.postMessage({ file } satisfies CopyRequest);
  return { result, cancel: () => worker.terminate() };
}
