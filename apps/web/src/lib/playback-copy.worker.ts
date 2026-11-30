// The AIFF playback copy's Worker (ADR 0021, #305): encodes and checks off the main thread, so the upload form stays
// responsive. Loaded only when an AIFF is uploaded (by playback-copy-client.ts). libflac.js (MIT; libFLAC is BSD) is
// vendored in public/vendor/libflac/ (unit/vendor-libflac.spec.ts keeps it identical to the npm package) and loaded as a
// classic script, which finds its .wasm beside it through FLAC_SCRIPT_LOCATION.
import { makePlaybackCopy, type SourceFormat } from "./playback-copy";
import type { FlacLib } from "./flac-encoder";

export type CopyRequest = { file: Blob };
export type CopyMessage =
  | { type: "progress"; fraction: number }
  | { type: "done"; ok: true; blob: Blob; size: number; sha256: string; md5: string; kind: "lossless" | "preview_24bit"; clipped: number; source: SourceFormat }
  | { type: "done"; ok: false; reason: "unreadable" | "check-failed" | "error" };

const LIB = "/vendor/libflac/";
type Loaded = FlacLib & { isReady(): boolean; on(event: "ready", f: () => void): void };
const scope = self as unknown as {
  FLAC_SCRIPT_LOCATION?: string;
  Flac?: Loaded;
  importScripts?: (url: string) => void;
  postMessage(m: CopyMessage): void;
  onmessage: ((e: MessageEvent<CopyRequest>) => void) | null;
};

async function loadFlac(): Promise<FlacLib> {
  scope.FLAC_SCRIPT_LOCATION = LIB;
  const url = `${LIB}libflac.min.wasm.js`;
  try {
    scope.importScripts!(url); // a classic worker
  } catch {
    // A module worker has no importScripts: run the script in the global scope instead.
    const code = await (await fetch(url)).text();
    (0, eval)(code);
  }
  const Flac = scope.Flac;
  if (!Flac) throw new Error("libflac.js didn't load");
  await new Promise<void>((resolve) => (Flac.isReady() ? resolve() : Flac.on("ready", () => resolve())));
  return Flac;
}

let flac: Promise<FlacLib> | null = null;

scope.onmessage = async ({ data }) => {
  try {
    flac ??= loadFlac();
    const copy = await makePlaybackCopy(await flac, data.file, (fraction) => scope.postMessage({ type: "progress", fraction }));
    if (!copy.ok) return scope.postMessage({ type: "done", ok: false, reason: copy.reason });
    scope.postMessage({
      type: "done",
      ok: true,
      blob: new Blob(copy.parts as BlobPart[], { type: "audio/flac" }),
      size: copy.bytes,
      sha256: copy.sha256,
      md5: copy.md5,
      kind: copy.kind,
      clipped: copy.clipped,
      source: copy.source,
    });
  } catch (e) {
    console.warn("couldn't make the playback copy", e);
    scope.postMessage({ type: "done", ok: false, reason: "error" });
  }
};
