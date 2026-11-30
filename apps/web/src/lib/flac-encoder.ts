// The AIFF playback copy (ADR 0021, #305): a seekable FLAC written from an AIFF's samples with libflac.js (WASM, MIT;
// libFLAC is BSD), and the two checks that prove it. Moved from the spike's flac-writer.js (docs/spikes/2026-11-28-playback/).
// Pure: the libFLAC module is passed in, so the Worker (playback-copy.worker.ts) and the unit tests (Node,
// unit/flac-encoder.spec.ts) run the same code.
//
// libFLAC's *stream* encoder (the only one libflac.js exposes) can't seek back in its output, so it leaves the STREAMINFO
// MD5 as zeros and writes no SEEKTABLE. We keep libFLAC's frames and write the header ourselves: STREAMINFO with the
// real MD5, then a SEEKTABLE with a point every 0.25 s (Chromium seeks to the point before the target and downloads
// forward from it, so sparse points made seeks slower than none; spike #156).
import type { PcmFormat } from "./pcm-format";
import { Md5 } from "./md5";

/** The part of libflac.js this module uses (its own typings are a global namespace, awkward to import). */
export type FlacLib = {
  create_libflac_encoder(rate: number, channels: number, bps: number, level: number, totalSamples: number, verify: boolean, blockSize: number): number;
  init_encoder_stream(
    enc: number,
    write: (data: Uint8Array, bytes: number, samples: number, frame: number) => void,
    metadata?: (meta: { md5sum?: string } | undefined) => void,
  ): number;
  FLAC__stream_encoder_process_interleaved(enc: number, pcm: Int32Array, frames: number): boolean;
  FLAC__stream_encoder_get_state(enc: number): number;
  FLAC__stream_encoder_finish(enc: number): boolean;
  FLAC__stream_encoder_delete(enc: number): void;
  create_libflac_decoder(verify: boolean): number;
  FLAC__stream_decoder_set_md5_checking(dec: number, on: boolean): boolean;
  init_decoder_stream(
    dec: number,
    read: (bytes: number) => { buffer: Uint8Array | undefined; readDataLength: number; error?: boolean },
    write: (channels: Uint8Array[], frame: { blocksize: number; bitsPerSample: number }) => void,
    error: (code: number, description: string) => void,
  ): number;
  FLAC__stream_decoder_process_until_end_of_stream(dec: number): boolean;
  FLAC__stream_decoder_finish(dec: number): boolean;
  FLAC__stream_decoder_delete(dec: number): void;
};

/** One SEEKTABLE point: the first sample of a frame, its byte offset after the header, and its sample count. */
export type SeekPoint = { sample: number; offset: number; samples: number };

/** Seconds between seek points (spike #156: 0.25 s). */
export const SEEK_EVERY_SEC = 0.25;

/**
 * How an AIFF becomes FLAC. Integer samples of 24 bits or less are encoded at their container depth (8, 16 or 24 bits:
 * a 20-bit AIFF sits left-justified in 3 bytes, and FLAC stores those low zero bits for free), so the copy is lossless.
 * Float and 32-bit integer become a 24-bit preview (ADR 0021).
 */
export function copyDepth(fmt: Pick<PcmFormat, "kind" | "bytes">): { bits: 8 | 16 | 24; preview: boolean } {
  if (fmt.kind === "float" || fmt.bytes === 4) return { bits: 24, preview: true };
  return { bits: (fmt.bytes * 8) as 8 | 16 | 24, preview: false };
}

const MAX24 = 8388607;
const MIN24 = -8388608;

/**
 * One slice of samples as libFLAC's interleaved Int32Array. Integer samples of 24 bits or less pass through exactly.
 * Float and 32-bit integer are quantized to 24-bit: round to nearest, no dither (RG), clipped at full scale and counted
 * (float above ±1.0, or a 32-bit value that rounds past the 24-bit maximum). A NaN sample becomes 0, uncounted.
 */
export function toInt32(buf: ArrayBuffer, fmt: PcmFormat): { pcm: Int32Array; clipped: number } {
  const v = new DataView(buf);
  const le = fmt.littleEndian;
  const n = Math.floor(buf.byteLength / fmt.bytes);
  const out = new Int32Array(n);
  let clipped = 0;
  const quantize = (x: number, k: number) => {
    const r = Math.round(x);
    if (r > MAX24) {
      out[k] = MAX24;
      clipped++;
    } else if (r < MIN24) {
      out[k] = MIN24;
      clipped++;
    } else out[k] = r || 0; // NaN -> 0
  };
  if (fmt.kind === "float") {
    if (fmt.bytes === 4) for (let k = 0; k < n; k++) quantize(v.getFloat32(k * 4, le) * 8388608, k);
    else for (let k = 0; k < n; k++) quantize(v.getFloat64(k * 8, le) * 8388608, k);
  } else if (fmt.bytes === 4) {
    for (let k = 0; k < n; k++) quantize(v.getInt32(k * 4, le) / 256, k);
  } else if (fmt.bytes === 3) {
    for (let k = 0, b = 0; k < n; k++, b += 3) {
      out[k] = le
        ? v.getUint8(b) | (v.getUint8(b + 1) << 8) | (v.getInt8(b + 2) << 16)
        : (v.getInt8(b) << 16) | (v.getUint8(b + 1) << 8) | v.getUint8(b + 2);
    }
  } else if (fmt.bytes === 2) {
    for (let k = 0; k < n; k++) out[k] = v.getInt16(k * 2, le);
  } else {
    for (let k = 0; k < n; k++) out[k] = fmt.unsigned8 ? v.getUint8(k) - 128 : v.getInt8(k);
  }
  return { pcm: out, clipped };
}

/**
 * One slice of a lossless source's samples in FLAC's MD5 layout (signed, little-endian, at the encoded depth,
 * interleaved), straight from the file's bytes: big-endian samples are byte-swapped, little-endian ones copied. This is
 * check 1's independent path (ADR 0021): its MD5 must equal the one libFLAC computes from `toInt32`'s output, so a bug in
 * either conversion fails the copy. Integer sources of 24 bits or less only (a preview has no lossless source layout).
 */
export function canonicalBytes(buf: ArrayBuffer, fmt: PcmFormat): Uint8Array {
  const src = new Uint8Array(buf);
  const bytes = fmt.bytes;
  if (fmt.kind !== "int" || bytes > 3) throw new Error("canonicalBytes: lossless integer sources only");
  if (bytes === 1) return fmt.unsigned8 ? src.map((b) => b ^ 0x80) : src;
  if (fmt.littleEndian) return src;
  const out = new Uint8Array(src.length - (src.length % bytes));
  for (let i = 0; i < out.length; i += bytes) for (let j = 0; j < bytes; j++) out[i + j] = src[i + bytes - 1 - j];
  return out;
}

/**
 * The header our wrapper writes in front of libFLAC's frames: `fLaC`, the STREAMINFO libFLAC wrote with its MD5 filled
 * in (and its last-block flag cleared), then a SEEKTABLE marked as the last metadata block.
 * `streaminfo` is the 34-byte STREAMINFO body. Exported for its unit tests.
 */
export function flacHeader(streaminfo: Uint8Array, md5Hex: string, seek: readonly SeekPoint[]): Uint8Array {
  if (streaminfo.length !== 34) throw new Error("STREAMINFO is 34 bytes");
  if (!/^[0-9a-f]{32}$/.test(md5Hex)) throw new Error("MD5 is 32 hex characters");
  const out = new Uint8Array(4 + 4 + 34 + 4 + seek.length * 18);
  const v = new DataView(out.buffer);
  out.set([0x66, 0x4c, 0x61, 0x43], 0); // fLaC
  out.set([0x00, 0, 0, 34], 4); // STREAMINFO (type 0), not last, 34 bytes
  out.set(streaminfo, 8);
  for (let i = 0; i < 16; i++) out[8 + 18 + i] = parseInt(md5Hex.slice(i * 2, i * 2 + 2), 16);
  const at = 8 + 34;
  const len = seek.length * 18;
  out.set([0x80 | 3, (len >> 16) & 255, (len >> 8) & 255, len & 255], at); // SEEKTABLE (type 3), last block
  seek.forEach((p, i) => {
    const o = at + 4 + i * 18;
    v.setBigUint64(o, BigInt(p.sample));
    v.setBigUint64(o + 8, BigInt(p.offset));
    v.setUint16(o + 16, p.samples);
  });
  return out;
}

export type FlacCopy = {
  /** The whole file, in order (header, then libFLAC's frames). */
  parts: Uint8Array[];
  bytes: number;
  /** libFLAC's MD5 of the PCM it was given (hex). */
  md5: string;
  seekPoints: number;
};

/**
 * A FLAC encoder for `totalFrames` frames at `bits` per sample. `write` takes interleaved whole frames; `finish`
 * returns the file. Compression level 5 (libFLAC's default, spike #156).
 */
export function encodeFlac(
  Flac: FlacLib,
  opts: { sampleRate: number; channels: number; bits: number; totalFrames: number; level?: number; seekEverySec?: number },
) {
  const { sampleRate, channels, bits, totalFrames, level = 5, seekEverySec = SEEK_EVERY_SEC } = opts;
  const enc = Flac.create_libflac_encoder(sampleRate, channels, bits, level, totalFrames, false, 0);
  if (!enc) throw new Error("create_libflac_encoder failed");
  const header: Uint8Array[] = [];
  const frames: Uint8Array[] = [];
  const seek: SeekPoint[] = [];
  let audioBytes = 0;
  let md5: string | null = null;
  let nextSeekSample = 0;
  let samplesSoFar = 0;
  const status = Flac.init_encoder_stream(
    enc,
    (data, n, samples) => {
      const chunk = data.slice(0, n);
      if (samples === 0 && frames.length === 0) {
        header.push(chunk); // fLaC + metadata blocks
        return;
      }
      if (samples > 0) {
        if (samplesSoFar >= nextSeekSample) {
          seek.push({ sample: samplesSoFar, offset: audioBytes, samples });
          nextSeekSample += seekEverySec * sampleRate;
        }
        samplesSoFar += samples;
      }
      frames.push(chunk);
      audioBytes += n;
    },
    (meta) => {
      if (meta?.md5sum) md5 = meta.md5sum;
    },
  );
  if (status !== 0) {
    Flac.FLAC__stream_encoder_delete(enc);
    throw new Error(`init_encoder_stream failed: ${status}`);
  }
  let open = true;
  const close = () => {
    if (!open) return;
    open = false;
    Flac.FLAC__stream_encoder_delete(enc);
  };
  return {
    /** Interleaved whole frames (samples per channel = pcm.length / channels). */
    write(pcm: Int32Array) {
      if (!Flac.FLAC__stream_encoder_process_interleaved(enc, pcm, pcm.length / channels)) {
        const state = Flac.FLAC__stream_encoder_get_state(enc);
        close();
        throw new Error(`FLAC encode failed, state ${state}`);
      }
    },
    finish(): FlacCopy {
      const ok = Flac.FLAC__stream_encoder_finish(enc);
      close();
      if (!ok) throw new Error("FLAC encoder finish failed");
      const head = concat(header);
      if (String.fromCharCode(...head.subarray(0, 4)) !== "fLaC" || (head[4] & 0x7f) !== 0) throw new Error("no STREAMINFO");
      if (!md5 || samplesSoFar !== totalFrames) throw new Error("libFLAC didn't report the whole stream");
      const parts = [flacHeader(head.slice(8, 8 + 34), md5, seek), ...frames];
      return { parts, bytes: parts.reduce((s, p) => s + p.length, 0), md5, seekPoints: seek.length };
    },
    /** Frees the encoder without finishing (a cancelled or failed copy). */
    abort: close,
  };
}

/**
 * Check 2 (ADR 0021): decode the finished file, header included, and confirm it holds exactly `expected`: libFLAC's own
 * MD5 check against STREAMINFO passes (and STREAMINFO states `expected.md5`), the decoded PCM's MD5 (computed here, in FLAC's layout) equals `expected.md5`,
 * and every frame is there. Catches a bug in our header writer, which check 1 can't.
 */
export function verifyFlac(
  Flac: FlacLib,
  parts: readonly Uint8Array[],
  expected: { md5: string; totalFrames: number; channels: number; bits: number },
  onProgress?: (fraction: number) => void,
): boolean {
  const total = parts.reduce((s, p) => s + p.length, 0);
  let read = 0;
  // The STREAMINFO MD5 itself: with zeros there, libFLAC would skip its own check and a player would see no MD5.
  const head = concat(parts.slice(0, 1)).subarray(0, 42);
  const stated = Array.from(head.subarray(26, 42), (b) => b.toString(16).padStart(2, "0")).join("");
  if (head.length < 42 || String.fromCharCode(...head.subarray(0, 4)) !== "fLaC" || stated !== expected.md5) return false;
  const dec = Flac.create_libflac_decoder(false);
  if (!dec) return false;
  try {
    Flac.FLAC__stream_decoder_set_md5_checking(dec, true);
    let part = 0;
    let at = 0;
    const md5 = new Md5();
    const bytesPerSample = expected.bits / 8;
    let frames = 0;
    let failed = false;
    const status = Flac.init_decoder_stream(
      dec,
      (want) => {
        while (part < parts.length && at >= parts[part].length) {
          part++;
          at = 0;
        }
        if (part >= parts.length) return { buffer: undefined, readDataLength: 0 };
        const chunk = parts[part].subarray(at, at + want);
        at += chunk.length;
        read += chunk.length;
        onProgress?.(read / total);
        return { buffer: chunk, readDataLength: chunk.length };
      },
      (channels, frame) => {
        if (channels.length !== expected.channels || frame.bitsPerSample !== expected.bits) {
          failed = true;
          return;
        }
        const n = frame.blocksize;
        // libflac.js hands each channel back as little-endian samples, widened to an even size (24-bit as 4 bytes, 8-bit
        // as 2), so take the low bytes of each.
        const stride = channels[0].length / n;
        if (!Number.isInteger(stride) || stride < bytesPerSample) {
          failed = true;
          return;
        }
        const out = new Uint8Array(n * channels.length * bytesPerSample);
        for (let i = 0, o = 0; i < n; i++) {
          for (const ch of channels) {
            for (let b = 0; b < bytesPerSample; b++) out[o++] = ch[i * stride + b];
          }
        }
        md5.update(out);
        frames += n;
      },
      () => {
        failed = true;
      },
    );
    if (status !== 0) return false;
    const decoded = Flac.FLAC__stream_decoder_process_until_end_of_stream(dec);
    const md5Ok = Flac.FLAC__stream_decoder_finish(dec);
    return Boolean(decoded) && Boolean(md5Ok) && !failed && frames === expected.totalFrames && md5.digestHex() === expected.md5;
  } finally {
    Flac.FLAC__stream_decoder_delete(dec);
  }
}

function concat(chunks: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((s, c) => s + c.length, 0));
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}
