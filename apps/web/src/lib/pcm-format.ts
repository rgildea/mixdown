// The PCM layout of an uncompressed WAV or AIFF: where the samples are and how they're stored. Shared by the waveform
// scan (ADR 0010), the pick-time content check (#24, #305) and the AIFF playback copy (ADR 0021). Both formats are IFF
// files: a chunk is a 4-byte id, a 4-byte size (little-endian in RIFF, big-endian in AIFF) and a body padded to an even
// length, so one walker reads both. Pure apart from the Blob it reads, so unit tests feed it buffers
// (unit/read-wav-format.spec.ts, unit/read-aiff-format.spec.ts).

export type PcmFormat = {
  kind: "int" | "float";
  /** Bytes per sample in the file (an AIFF's 20-bit samples sit in 3 bytes, left-justified). */
  bytes: number;
  channels: number;
  sampleRate: number;
  dataStart: number;
  /** Whole frames only. */
  dataBytes: number;
  /** WAV and AIFF-C `sowt` are little-endian; AIFF is big-endian. */
  littleEndian: boolean;
  /** 8-bit WAV is unsigned; every other integer layout is signed. */
  unsigned8: boolean;
};
export type WavFormat = PcmFormat;
export type AiffFormat = PcmFormat & {
  /** The `sampleSize` the header states (e.g. 20 for 20-bit in 3 bytes). */
  bits: number;
  /** `NONE` for plain AIFF, else the AIFF-C compression type. */
  compression: string;
};

export type Read = (start: number, length: number) => Promise<DataView>;
export type Chunk = { id: string; size: number; body: number };

export const reader = (file: Blob): Read => async (start, length) =>
  new DataView(await file.slice(start, start + length).arrayBuffer());
export const tag = (v: DataView, at: number) =>
  at + 4 <= v.byteLength ? String.fromCharCode(v.getUint8(at), v.getUint8(at + 1), v.getUint8(at + 2), v.getUint8(at + 3)) : "";

/**
 * The chunks from `start` to `end`, header by header (bodies aren't read). Stops at a truncated header. The one IFF
 * walker: WAV and AIFF formats here, and their tags (`LIST/INFO`, `ID3 `) in audio-tags.ts (#327).
 */
export async function* chunks(read: Read, start: number, end: number, littleEndian: boolean): AsyncGenerator<Chunk> {
  for (let at = start, n = 0; at + 8 <= end && n < 10_000; n++) {
    const head = await read(at, 8);
    if (head.byteLength < 8) return;
    const size = head.getUint32(4, littleEndian);
    yield { id: tag(head, 0), size, body: at + 8 };
    at += 8 + size + (size % 2); // chunks are padded to an even length
  }
}

/**
 * Walks the RIFF chunks (fmt may be preceded by bext/LIST/JUNK chunks of any size) to find fmt and data.
 * Null for a header the scanner can't read; a data chunk shorter than one frame comes back as dataBytes 0 (the scan
 * then refuses it). Unit tests: unit/read-wav-format.spec.ts (#125).
 */
export async function readWavFormat(file: Blob): Promise<WavFormat | null> {
  const read = reader(file);
  const riff = await read(0, 12);
  if (riff.byteLength < 12 || tag(riff, 0) !== "RIFF" || tag(riff, 8) !== "WAVE") return null;

  let fmt: Omit<WavFormat, "dataStart" | "dataBytes"> | null = null;
  for await (const { id, size, body } of chunks(read, 12, file.size, true)) {
    if (id === "fmt ") {
      const f = await read(body, Math.min(size, 40));
      if (f.byteLength < 16) return null;
      let code = f.getUint16(0, true);
      const channels = f.getUint16(2, true);
      const sampleRate = f.getUint32(4, true);
      const blockAlign = f.getUint16(12, true);
      const bits = f.getUint16(14, true);
      // WAVE_FORMAT_EXTENSIBLE: the real format code is the first 2 bytes of the SubFormat GUID.
      if (code === 0xfffe && f.byteLength >= 26) code = f.getUint16(24, true);
      const kind = code === 1 ? "int" : code === 3 ? "float" : null;
      const bytes = bits / 8;
      const ok =
        kind !== null &&
        channels >= 1 &&
        sampleRate > 0 &&
        blockAlign === channels * bytes &&
        (kind === "int" ? [1, 2, 3, 4].includes(bytes) : [4, 8].includes(bytes));
      if (!ok) return null; // e.g. compressed (ADPCM) WAVs, or 12-bit samples padded oddly
      fmt = { kind, bytes, channels, sampleRate, littleEndian: true, unsigned8: bytes === 1 };
    } else if (id === "data") {
      if (!fmt) return null;
      // Streamed WAVs may record 0 or 0xFFFFFFFF as the size; trust the file length then.
      const available = file.size - body;
      const dataBytes = size === 0 || size > available ? available : size;
      return { ...fmt, dataStart: body, dataBytes: dataBytes - (dataBytes % (fmt.channels * fmt.bytes)) };
    }
  }
  return null;
}

/**
 * AIFF-C compression types that are plain PCM: `NONE` and `twos` (big-endian integer), `sowt` (little-endian integer),
 * `fl32`/`fl64` (big-endian float; some writers use upper case). Anything else (`ima4`, `ulaw`, `alaw`…) is compressed.
 */
const PCM_COMPRESSION: Record<string, { kind: "int" | "float"; littleEndian: boolean; bits?: number }> = {
  NONE: { kind: "int", littleEndian: false },
  twos: { kind: "int", littleEndian: false },
  sowt: { kind: "int", littleEndian: true },
  fl32: { kind: "float", littleEndian: false, bits: 32 },
  FL32: { kind: "float", littleEndian: false, bits: 32 },
  fl64: { kind: "float", littleEndian: false, bits: 64 },
  FL64: { kind: "float", littleEndian: false, bits: 64 },
};

/** An 80-bit IEEE 754 extended float (AIFF's sample rate): sign + 15-bit exponent, then a 64-bit mantissa. */
export function readExtended(v: DataView, at: number): number {
  const exp = v.getUint16(at) & 0x7fff;
  const sign = v.getUint16(at) & 0x8000 ? -1 : 1;
  const hi = v.getUint32(at + 2);
  const lo = v.getUint32(at + 6);
  if (exp === 0 && hi === 0 && lo === 0) return 0;
  if (exp === 0x7fff) return NaN;
  return sign * (hi * 2 ** (exp - 16383 - 31) + lo * 2 ** (exp - 16383 - 63));
}

export type AiffRead = { ok: true; format: AiffFormat } | { ok: false; compression?: string };

/**
 * Walks an AIFF or AIFF-C file's chunks to find COMM (channels, frames, sample size, rate, compression) and SSND (the
 * samples, after its offset and block size fields). `{ ok: false, compression }` for a compressed AIFF-C (its type,
 * e.g. `ima4`), `{ ok: false }` for anything else it can't read. A sample rate must be a whole number of Hz (FLAC
 * stores it so), at most 655,350.
 */
export async function readAiffFormat(file: Blob): Promise<AiffRead> {
  const read = reader(file);
  const form = await read(0, 12);
  const type = tag(form, 8);
  if (form.byteLength < 12 || tag(form, 0) !== "FORM" || (type !== "AIFF" && type !== "AIFC")) return { ok: false };

  let comm: { channels: number; frames: number; bits: number; sampleRate: number; compression: string } | null = null;
  let ssnd: { start: number; bytes: number } | null = null;
  for await (const { id, size, body } of chunks(read, 12, file.size, false)) {
    if (id === "COMM") {
      const c = await read(body, Math.min(size, 22));
      if (c.byteLength < 18) return { ok: false };
      const compression = type === "AIFC" ? (c.byteLength >= 22 ? tag(c, 18) : "") : "NONE";
      comm = { channels: c.getInt16(0), frames: c.getUint32(2), bits: c.getInt16(6), sampleRate: readExtended(c, 8), compression };
    } else if (id === "SSND") {
      const s = await read(body, 8);
      if (s.byteLength < 8) return { ok: false };
      const offset = s.getUint32(0);
      const start = body + 8 + offset;
      // A writer that never went back to fill in the size: trust the file length, as for WAV.
      const stated = size >= 8 + offset ? size - 8 - offset : 0;
      const available = Math.max(0, file.size - start);
      ssnd = { start, bytes: size === 0 || stated > available ? available : stated };
    }
    if (comm && ssnd) break;
  }
  if (!comm) return { ok: false };
  const pcm = PCM_COMPRESSION[comm.compression];
  if (!pcm) return comm.compression ? { ok: false, compression: comm.compression } : { ok: false };
  if (!ssnd) return { ok: false };

  const bits = pcm.bits ?? comm.bits;
  const bytes = Math.ceil(bits / 8);
  const rate = comm.sampleRate;
  const ok =
    comm.channels >= 1 &&
    comm.channels <= 8 && // FLAC's limit
    Number.isInteger(rate) &&
    rate > 0 &&
    rate <= 655_350 &&
    bits >= 1 &&
    (pcm.kind === "int" ? bits <= 32 : true);
  if (!ok) return { ok: false };
  const frameBytes = comm.channels * bytes;
  // COMM's frame count is the writer's word for how many there are; a truncated file has fewer.
  const whole = Math.min(ssnd.bytes - (ssnd.bytes % frameBytes), comm.frames * frameBytes);
  return {
    ok: true,
    format: {
      kind: pcm.kind,
      bytes,
      bits,
      channels: comm.channels,
      sampleRate: rate,
      dataStart: ssnd.start,
      dataBytes: whole,
      littleEndian: pcm.littleEndian,
      unsigned8: false,
      compression: comm.compression,
    },
  };
}

/** Whether an AIFF plays as a 24-bit preview rather than a lossless copy (ADR 0021): float, or integer above 24 bits. */
export const isPreview = (f: Pick<AiffFormat, "kind" | "bits">) => f.kind === "float" || f.bits > 24;

/**
 * Normalized (-1…1) sample reader over one slice of samples. Little-endian layouts read through typed arrays (slices
 * are fresh ArrayBuffers, so they align); big-endian ones through a DataView.
 */
export function toSamples(buf: ArrayBuffer, fmt: PcmFormat): { length: number; get(i: number): number } {
  if (!fmt.littleEndian) {
    const v = new DataView(buf);
    const length = Math.floor(buf.byteLength / fmt.bytes);
    if (fmt.kind === "float") {
      return fmt.bytes === 4
        ? { length, get: (i) => v.getFloat32(i * 4) }
        : { length, get: (i) => v.getFloat64(i * 8) };
    }
    switch (fmt.bytes) {
      case 1:
        return { length, get: (i) => v.getInt8(i) / 128 }; // AIFF 8-bit is signed
      case 2:
        return { length, get: (i) => v.getInt16(i * 2) / 32768 };
      case 3:
        return { length, get: (i) => ((v.getInt8(i * 3) << 16) | (v.getUint8(i * 3 + 1) << 8) | v.getUint8(i * 3 + 2)) / 8388608 };
      default:
        return { length, get: (i) => v.getInt32(i * 4) / 2147483648 };
    }
  }
  if (fmt.kind === "float") {
    const a = fmt.bytes === 4 ? new Float32Array(buf) : new Float64Array(buf);
    return { length: a.length, get: (i) => a[i] };
  }
  switch (fmt.bytes) {
    case 1: {
      const a = new Uint8Array(buf);
      return fmt.unsigned8
        ? { length: a.length, get: (i) => (a[i] - 128) / 128 } // 8-bit WAV is unsigned
        : { length: a.length, get: (i) => ((a[i] << 24) >> 24) / 128 };
    }
    case 2: {
      const a = new Int16Array(buf);
      return { length: a.length, get: (i) => a[i] / 32768 };
    }
    case 3: {
      const a = new Uint8Array(buf);
      return {
        length: a.length / 3,
        get: (i) => {
          const o = i * 3;
          return ((a[o] | (a[o + 1] << 8) | (a[o + 2] << 16)) << 8 >> 8) / 8388608; // sign-extend 24 bits
        },
      };
    }
    default: {
      const a = new Int32Array(buf);
      return { length: a.length, get: (i) => a[i] / 2147483648 };
    }
  }
}
