// Shared by the FLAC unit tests: libflac.js's WASM build (the one the upload Worker loads), in Node.
import { createRequire } from "node:module";
import type { FlacLib } from "../src/lib/flac-encoder";

const load = createRequire(__filename);

/** libflac.js's WASM build in Node. Emscripten fetches the .wasm when `fetch` exists, which fails on a file path. */
export async function loadFlac(): Promise<FlacLib> {
  const fetch = globalThis.fetch;
  // @ts-expect-error hidden while the module loads, so it reads the .wasm from disk
  delete globalThis.fetch;
  try {
    const lib = load("libflacjs")("min.wasm");
    await new Promise<void>((r) => (lib.isReady() ? r() : lib.on("ready", () => r())));
    return lib;
  } finally {
    globalThis.fetch = fetch;
  }
}

