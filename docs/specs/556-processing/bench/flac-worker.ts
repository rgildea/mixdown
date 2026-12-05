// Bench worker (spike #556): the app's makePlaybackCopy, with libflac.js inlined by build.mjs (a standalone page has no /vendor path).
import { makePlaybackCopy } from "@lib/playback-copy";
const g = self as any;
let ready: Promise<any> | null = null;
// build.mjs puts libflac.js ahead of this bundle in the Worker's script, so `Flac` is already a global here.
function load() {
  return new Promise((r) => (g.Flac.isReady() ? r(g.Flac) : g.Flac.on("ready", () => r(g.Flac))));
}
g.onmessage = async ({ data }: MessageEvent<{ file: Blob }>) => {
  try {
    ready ??= load();
    const F = await ready;
    const t0 = performance.now();
    const copy = await makePlaybackCopy(F, data.file);
    g.postMessage({ ok: copy.ok, ms: performance.now() - t0, size: copy.ok ? copy.bytes : 0, blob: copy.ok ? new Blob(copy.parts as BlobPart[], { type: "audio/flac" }) : null });
  } catch (e) {
    g.postMessage({ ok: false, error: String(e) });
  }
};
