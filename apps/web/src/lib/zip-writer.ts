// Streams a stored zip (#384): each file's bytes are read once, in order, and passed straight through with its records
// around them (zip-rules.ts), so memory stays at one chunk whatever the zip's size. No DOM: it runs in the browser and
// in the unit tests (unit/zip-writer.spec.ts) alike.

import { crc32, dataDescriptor, localHeader, zipEnd, zipLayout, type ZipOptions } from "@/lib/zip-rules";

/** One file to put in the zip: its entry name, its exact size, and how to start reading its bytes (when its turn comes). */
export type ZipSource = { name: string; size: number; open: (signal: AbortSignal) => Promise<ReadableStream<Uint8Array>> };

/** Where the zip has got to: the entry being written (0-based) and the bytes written so far, of `total`. */
export type ZipProgress = { entry: number; written: number; total: number };

/** Thrown when a file's bytes don't add up to the size it was released with: the zip would be broken. */
export class ZipSizeError extends Error {
  readonly entry: number;
  readonly expected: number;
  readonly got: number;

  constructor(entry: number, expected: number, got: number) {
    super(`File ${entry + 1} had ${got} bytes, expected ${expected}`);
    this.entry = entry;
    this.expected = expected;
    this.got = got;
  }
}

/** The zip's exact size in bytes, known before any file is read. */
export function zipSize(files: readonly Pick<ZipSource, "name" | "size">[], opts?: ZipOptions): number {
  return zipLayout(files, opts).total;
}

/**
 * The zip's bytes, chunk by chunk. A file is opened only when its turn comes (so a short-lived link is signed just
 * before it's used); `onProgress` hears after each chunk. Stops with the signal's reason when aborted, and with a
 * ZipSizeError when a file's length differs from its stated size.
 */
export async function* zipChunks(
  files: readonly ZipSource[],
  { when = new Date(), signal = new AbortController().signal, onProgress, ...opts }: ZipOptions & {
    when?: Date;
    signal?: AbortSignal;
    onProgress?: (p: ZipProgress) => void;
  } = {},
): AsyncGenerator<Uint8Array> {
  const layout = zipLayout(files, opts);
  const crcs: number[] = [];
  let written = 0;
  const emit = (b: Uint8Array, entry: number) => {
    written += b.length;
    onProgress?.({ entry, written, total: layout.total });
    return b;
  };

  for (const [i, e] of layout.entries.entries()) {
    signal.throwIfAborted();
    const stream = await files[i].open(signal);
    yield emit(localHeader(e, when), i);
    const reader = stream.getReader();
    let crc = 0;
    let got = 0;
    try {
      for (;;) {
        signal.throwIfAborted();
        const { done, value } = await reader.read();
        if (done) break;
        got += value.length;
        if (got > e.size) throw new ZipSizeError(i, e.size, got);
        crc = crc32(value, crc);
        yield emit(value, i);
      }
    } finally {
      reader.releaseLock();
      if (signal.aborted || got !== e.size) await stream.cancel().catch(() => {});
    }
    if (got !== e.size) throw new ZipSizeError(i, e.size, got);
    crcs.push(crc);
    yield emit(dataDescriptor(e, crc), i);
  }
  yield emit(zipEnd(layout, crcs, when, opts), Math.max(0, files.length - 1));
}
