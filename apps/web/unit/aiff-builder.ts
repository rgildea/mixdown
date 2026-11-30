// Hand-built AIFF and AIFF-C files for the unit tests (#305): chunks, COMM, SSND, and the 80-bit sample rate.

/** One IFF chunk: id, big-endian size (or `size` to lie about it), body, and a pad byte if the body is odd. */
export function chunk(id: string, body: Uint8Array | Buffer, size = body.length): Buffer {
  const head = Buffer.alloc(8);
  head.write(id, 0, "latin1");
  head.writeUInt32BE(size >>> 0, 4);
  return Buffer.concat([head, Buffer.from(body), Buffer.alloc(body.length % 2)]);
}

/** An 80-bit IEEE 754 extended float, as AIFF stores its sample rate. */
export function extended(x: number): Buffer {
  const b = Buffer.alloc(10);
  if (x === 0) return b;
  const exp = Math.floor(Math.log2(x));
  b.writeUInt16BE(exp + 16383, 0);
  const mantissa = BigInt(Math.round(x * 2 ** (63 - exp)));
  b.writeBigUInt64BE(mantissa, 2);
  return b;
}

export type Comm = { channels?: number; frames?: number; bits?: number; rate?: number; compression?: string };

export function commBody({ channels = 2, frames = 4, bits = 16, rate = 48000, compression }: Comm = {}): Buffer {
  const b = Buffer.alloc(8);
  b.writeInt16BE(channels, 0);
  b.writeUInt32BE(frames, 2);
  b.writeInt16BE(bits, 6);
  const parts = [b, extended(rate)];
  if (compression !== undefined) parts.push(Buffer.from(compression, "latin1"), Buffer.from([0])); // empty pstring name
  return Buffer.concat(parts);
}

export function ssndBody(samples: Buffer, offset = 0): Buffer {
  const h = Buffer.alloc(8);
  h.writeUInt32BE(offset, 0);
  return Buffer.concat([h, Buffer.alloc(offset), samples]);
}

/** A FORM file of `type` (AIFF or AIFC) holding these chunks. */
export function form(type: "AIFF" | "AIFC" | string, ...chunks: Buffer[]): Buffer {
  const body = Buffer.concat([Buffer.from(type, "latin1"), ...chunks]);
  return Buffer.concat([chunk("FORM", body).subarray(0, 8), body]);
}

export const blob = (b: Buffer) => new Blob([new Uint8Array(b)]);
