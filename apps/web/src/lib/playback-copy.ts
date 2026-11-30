// Making an AIFF's FLAC playback copy and proving it (ADR 0021, #305). Runs in the Worker (playback-copy.worker.ts) on the
// engineer's browser at upload; pure apart from the Blob it reads and the libFLAC module it's given, so the unit tests
// run it in Node on the fixtures (unit/playback-copy.spec.ts).
//
// Lossless (integer, 24 bits or less): check 1, the MD5 of the AIFF's own bytes in FLAC's layout, must equal libFLAC's
// MD5 of what it encoded; check 2, the finished file decodes to that MD5. A preview (float, 32-bit integer): only
// check 2, and the MD5 is the quantized 24-bit PCM's.
import { canonicalBytes, copyDepth, encodeFlac, toInt32, verifyFlac, type FlacLib } from "./flac-encoder";
import { Md5 } from "./md5";
import { Sha256 } from "./sha256";
import { readAiffFormat } from "./pcm-format";

/** The scanner's slice size (ADR 0010): 2 MB, cut to whole frames. */
const SLICE_BYTES = 2 * 1024 * 1024;
/** Shares of the progress bar: encoding, then check 2's decode and the SHA-256 (#170), both several times faster. */
const ENCODE_SHARE = 0.8;
const VERIFY_SHARE = 0.12;

export type PlaybackKind = "lossless" | "preview_24bit";
export type SourceFormat = { format: "int" | "float"; bits: number };

export type PlaybackCopy =
  | {
      ok: true;
      parts: Uint8Array[];
      bytes: number;
      /** `mix_versions.pcm_md5`: the AIFF's PCM (lossless) or the 24-bit preview's (ADR 0021). */
      md5: string;
      /** The copy's SHA-256, signed into its upload URL as for the original (#170). */
      sha256: string;
      kind: PlaybackKind;
      /** Samples clipped making a 24-bit preview; always 0 for a lossless copy. */
      clipped: number;
      /** The AIFF's own sample format, from its header (#227): `mix_versions.source_sample_format` / `source_bits`. */
      source: SourceFormat;
    }
  | { ok: false; reason: "unreadable" | "check-failed" };

export async function makePlaybackCopy(
  Flac: FlacLib,
  file: Blob,
  onProgress?: (fraction: number) => void,
): Promise<PlaybackCopy> {
  const read = await readAiffFormat(file);
  if (!read.ok || read.format.dataBytes < 1) return { ok: false, reason: "unreadable" };
  const fmt = read.format;
  const { bits, preview } = copyDepth(fmt);
  const frameBytes = fmt.channels * fmt.bytes;
  const totalFrames = fmt.dataBytes / frameBytes;
  const enc = encodeFlac(Flac, { sampleRate: fmt.sampleRate, channels: fmt.channels, bits, totalFrames });
  const source = preview ? null : new Md5();
  const slice = SLICE_BYTES - (SLICE_BYTES % frameBytes);
  const end = fmt.dataStart + fmt.dataBytes;
  let clipped = 0;
  try {
    for (let at = fmt.dataStart; at < end; at += slice) {
      const buf = await file.slice(at, Math.min(at + slice, end)).arrayBuffer();
      if (buf.byteLength !== Math.min(slice, end - at)) return { ok: false, reason: "unreadable" }; // file changed or cut
      const r = toInt32(buf, fmt);
      clipped += r.clipped;
      enc.write(r.pcm);
      source?.update(canonicalBytes(buf, fmt));
      onProgress?.(((at + buf.byteLength - fmt.dataStart) / fmt.dataBytes) * ENCODE_SHARE);
    }
  } catch (e) {
    enc.abort();
    throw e;
  }
  const copy = enc.finish();
  if (source && source.digestHex() !== copy.md5) return { ok: false, reason: "check-failed" }; // check 1
  const decoded = verifyFlac(Flac, copy.parts, { md5: copy.md5, totalFrames, channels: fmt.channels, bits }, (f) =>
    onProgress?.(ENCODE_SHARE + f * VERIFY_SHARE),
  );
  if (!decoded) return { ok: false, reason: "check-failed" }; // check 2
  const hash = new Sha256();
  let hashed = 0;
  copy.parts.forEach((part, i) => {
    hash.update(part);
    hashed += part.length;
    // Parts are FLAC frames (a few KB each): report every 512th.
    if (i % 512 === 511) onProgress?.(ENCODE_SHARE + VERIFY_SHARE + (hashed / copy.bytes) * (1 - ENCODE_SHARE - VERIFY_SHARE));
  });
  onProgress?.(1);
  return {
    ok: true,
    parts: copy.parts,
    bytes: copy.bytes,
    md5: copy.md5,
    sha256: hash.digestHex(),
    kind: preview ? "preview_24bit" : "lossless",
    clipped,
    source: { format: fmt.kind, bits: fmt.bits },
  };
}

/**
 * Seconds left at the rate measured so far, or null until it's worth saying: after 2 s (a Mac finishes most copies
 * before then, so it never shows there) and 5% done. Rounded up to 5 s steps above 20 s, so it doesn't flicker.
 */
export function secondsLeft(fraction: number, elapsed: number): number | null {
  if (elapsed < 2 || fraction < 0.05 || fraction >= 1) return null;
  const left = (elapsed * (1 - fraction)) / fraction;
  return left > 20 ? Math.ceil(left / 5) * 5 : Math.max(1, Math.ceil(left));
}
