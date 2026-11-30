// MD5 of an AIFF's samples, for proving its FLAC playback copy is lossless (ADR 0021, #305). FLAC's STREAMINFO holds the
// MD5 of the PCM it encodes, in a canonical layout (signed, little-endian, at the encoded bit depth, interleaved), so the
// AIFF's own bytes, byte-swapped into that layout, must hash to the same value. MD5 is FLAC's choice, not ours: it's
// used here to check for mistakes, not as a security hash (the file's SHA-256, #170, is the record).
// Incremental, like sha256.ts, so a 500 MB file is hashed slice by slice. Pure: no DOM, no Node APIs. Checked against
// Node's own MD5 in unit/md5.spec.ts.

const S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4,
  11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];
const K = Uint32Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32));

/** Incremental MD5 (RFC 1321). `update` any number of times, then `digestHex` once. */
export class Md5 {
  private readonly h = new Uint32Array([0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476]);
  private readonly m = new Uint32Array(16);
  private readonly buf = new Uint8Array(64);
  private bufLen = 0;
  private bytes = 0;
  private done = false;

  update(data: Uint8Array): this {
    if (this.done) throw new Error("Md5: update after digest");
    this.bytes += data.length;
    let i = 0;
    if (this.bufLen > 0) {
      const take = Math.min(64 - this.bufLen, data.length);
      this.buf.set(data.subarray(0, take), this.bufLen);
      this.bufLen += take;
      i = take;
      if (this.bufLen < 64) return this;
      this.block(this.buf, 0);
      this.bufLen = 0;
    }
    for (; i + 64 <= data.length; i += 64) this.block(data, i);
    if (i < data.length) {
      this.buf.set(data.subarray(i), 0);
      this.bufLen = data.length - i;
    }
    return this;
  }

  digestHex(): string {
    if (this.done) throw new Error("Md5: digest twice");
    const bits = this.bytes * 8;
    const pad = new Uint8Array((this.bufLen < 56 ? 56 : 120) - this.bufLen + 8);
    pad[0] = 0x80;
    const v = new DataView(pad.buffer);
    v.setUint32(pad.length - 8, bits >>> 0, true);
    v.setUint32(pad.length - 4, Math.floor(bits / 2 ** 32), true);
    this.update(pad);
    this.done = true;
    let hex = "";
    for (const word of this.h) for (let b = 0; b < 4; b++) hex += ((word >>> (b * 8)) & 0xff).toString(16).padStart(2, "0");
    return hex;
  }

  private block(d: Uint8Array, at: number) {
    const m = this.m;
    for (let j = 0; j < 16; j++) {
      const o = at + j * 4;
      m[j] = d[o] | (d[o + 1] << 8) | (d[o + 2] << 16) | (d[o + 3] << 24);
    }
    let [a, b, c, e] = this.h;
    for (let j = 0; j < 64; j++) {
      let f: number;
      let g: number;
      if (j < 16) {
        f = (b & c) | (~b & e);
        g = j;
      } else if (j < 32) {
        f = (e & b) | (~e & c);
        g = (5 * j + 1) % 16;
      } else if (j < 48) {
        f = b ^ c ^ e;
        g = (3 * j + 5) % 16;
      } else {
        f = c ^ (b | ~e);
        g = (7 * j) % 16;
      }
      const t = (a + f + K[j] + m[g]) >>> 0;
      a = e;
      e = c;
      c = b;
      b = (b + ((t << S[j]) | (t >>> (32 - S[j])))) >>> 0;
    }
    this.h[0] += a;
    this.h[1] += b;
    this.h[2] += c;
    this.h[3] += e;
  }
}

/** 32 lowercase hex characters: the only form stored (`mix_versions.pcm_md5` CHECK). */
export const isMd5Hex = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{32}$/.test(value);
