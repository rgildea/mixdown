// Hand-built tagged files for unit/audio-tags.spec.ts (#327): ID3v2 tags, RIFF and IFF chunks, FLAC metadata blocks,
// MP4 atoms, and the first bytes of JPEG/PNG/GIF images. Byte layouts as the specs define them, built in code so
// every edge case (truncation, odd encodings, unsynchronisation) is one argument away.

export const bytes = (...parts: (Buffer | Uint8Array | string | number[])[]): Buffer =>
  Buffer.concat(parts.map((p) => (typeof p === "string" ? Buffer.from(p, "latin1") : Buffer.from(p as Uint8Array))));

export const blob = (b: Buffer) => new Blob([new Uint8Array(b)]);

const u32be = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
};
const u32le = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0);
  return b;
};
const syncsafe = (n: number) => Buffer.from([(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f]);

// --- Text encodings ---------------------------------------------------------------------------------------------

export const latin1 = (s: string) => Buffer.from(s, "latin1");
export const utf8 = (s: string) => Buffer.from(s, "utf8");
export const utf16le = (s: string) => Buffer.from(s, "utf16le");
export const utf16be = (s: string) => Buffer.from(s, "utf16le").swap16();

// --- ID3v2 ------------------------------------------------------------------------------------------------------

/** A text frame body: encoding byte, then the strings joined by NULs of the encoding's width. */
export function textBody(encoding: 0 | 1 | 2 | 3, ...values: string[]): Buffer {
  const enc = (s: string) =>
    encoding === 0
      ? latin1(s)
      : encoding === 1
        ? bytes([0xff, 0xfe], utf16le(s))
        : encoding === 2
          ? utf16be(s)
          : utf8(s);
  const nul = encoding === 1 || encoding === 2 ? [0, 0] : [0];
  const parts: Buffer[] = [];
  values.forEach((v, i) => parts.push(...(i ? [Buffer.from(nul)] : []), enc(v)));
  return bytes([encoding], ...parts);
}

export type Frame = { id: string; body: Buffer; flags?: number; size?: number };

/** One frame for a v2.2 (3-byte id and size), v2.3 (plain size) or v2.4 (syncsafe size) tag. */
export function frame(version: 2 | 3 | 4, { id, body, flags = 0, size = body.length }: Frame): Buffer {
  if (version === 2) return bytes(id, [(size >> 16) & 0xff, (size >> 8) & 0xff, size & 0xff], body);
  return bytes(id, version === 4 ? syncsafe(size) : u32be(size), [0, flags], body);
}

/** An ID3v2 tag: 10-byte header (syncsafe size of everything after it, or `size` to lie), then the body. */
export function id3(version: 2 | 3 | 4, body: Buffer, { flags = 0, size = body.length } = {}): Buffer {
  return bytes("ID3", [version, 0, flags], syncsafe(size), body);
}

export const id3Frames = (version: 2 | 3 | 4, ...frames: Frame[]) => id3(version, bytes(...frames.map((f) => frame(version, f))));

/** Inserts a 0x00 after every 0xFF (and so after a 0xFF that ends the data, as writers must before a frame header). */
export function unsync(b: Buffer): Buffer {
  const out: number[] = [];
  for (const x of b) {
    out.push(x);
    if (x === 0xff) out.push(0);
  }
  return Buffer.from(out);
}

/** APIC body: encoding, MIME, picture type, description, image. */
export const apic = (mime: string, type: number, image: Buffer, description = "", encoding: 0 | 3 = 0) =>
  bytes([encoding], mime, [0, type], encoding === 3 ? utf8(description) : latin1(description), [0], image);

/** v2.2 PIC body: encoding, 3-character format, picture type, description, image. */
export const pic = (format: string, type: number, image: Buffer) => bytes([0], format, [type], [0], image);

/** One MPEG-1 Layer III frame header and some zero bytes: what follows the tag in an MP3. */
export const mpegAudio = () => bytes([0xff, 0xfb, 0x90, 0x00], Buffer.alloc(400));

// --- Images (first bytes only: just enough for format and size) -------------------------------------------------

export function png(width: number, height: number): Buffer {
  return bytes([0x89], "PNG\r\n\x1a\n", u32be(13), "IHDR", u32be(width), u32be(height), [8, 6, 0, 0, 0], Buffer.alloc(40));
}

/** A JPEG with an APP1 (EXIF-sized) segment of `app1Bytes` before its SOF0 frame header. */
export function jpeg(width: number, height: number, app1Bytes = 0): Buffer {
  const seg = (marker: number, body: Buffer) => bytes([0xff, marker, ((body.length + 2) >> 8) & 0xff, (body.length + 2) & 0xff], body);
  const app0 = seg(0xe0, bytes("JFIF\0", [1, 1, 0, 0, 1, 0, 1, 0, 0]));
  const app1 = app1Bytes ? seg(0xe1, bytes("Exif\0\0", Buffer.alloc(app1Bytes))) : Buffer.alloc(0);
  const sof = seg(0xc0, Buffer.from([8, height >> 8, height & 0xff, width >> 8, width & 0xff, 3, 1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1]));
  return bytes([0xff, 0xd8], app0, app1, sof, [0xff, 0xda, 0, 2], Buffer.alloc(64), [0xff, 0xd9]);
}

export function gif(width: number, height: number): Buffer {
  const b = Buffer.alloc(13);
  b.write("GIF89a", 0, "latin1");
  b.writeUInt16LE(width, 6);
  b.writeUInt16LE(height, 8);
  return bytes(b, Buffer.alloc(20));
}

// --- RIFF (WAV) -------------------------------------------------------------------------------------------------

export function riffChunk(id: string, body: Buffer): Buffer {
  return bytes(id, u32le(body.length), body, Buffer.alloc(body.length % 2));
}

/** A 2 ch 16-bit 44.1 kHz fmt chunk. */
export const wavFmt = () => {
  const b = Buffer.alloc(16);
  b.writeUInt16LE(1, 0);
  b.writeUInt16LE(2, 2);
  b.writeUInt32LE(44100, 4);
  b.writeUInt32LE(44100 * 4, 8);
  b.writeUInt16LE(4, 12);
  b.writeUInt16LE(16, 14);
  return riffChunk("fmt ", b);
};

export const infoList = (entries: [string, Buffer][]) =>
  riffChunk("LIST", bytes("INFO", ...entries.map(([id, v]) => riffChunk(id, v))));

export function wav(...chunks: Buffer[]): Buffer {
  const body = Buffer.concat(chunks);
  return bytes("RIFF", u32le(4 + body.length), "WAVE", body);
}

// --- FLAC -------------------------------------------------------------------------------------------------------

export function flacBlock(type: number, body: Buffer, last = false): Buffer {
  return bytes([(last ? 0x80 : 0) | type, (body.length >> 16) & 0xff, (body.length >> 8) & 0xff, body.length & 0xff], body);
}

export const streamInfo = (last = false) => flacBlock(0, Buffer.alloc(34), last);

export function vorbisComment(comments: string[], vendor = "reference libFLAC 1.4.3"): Buffer {
  return bytes(
    u32le(Buffer.byteLength(vendor)),
    utf8(vendor),
    u32le(comments.length),
    ...comments.map((c) => bytes(u32le(Buffer.byteLength(c)), utf8(c))),
  );
}

export function flacPicture(type: number, mime: string, image: Buffer, { width = 0, height = 0, description = "" } = {}): Buffer {
  return bytes(
    u32be(type),
    u32be(mime.length),
    mime,
    u32be(Buffer.byteLength(description)),
    utf8(description),
    u32be(width),
    u32be(height),
    u32be(24),
    u32be(0),
    u32be(image.length),
    image,
  );
}

export const flac = (...blocks: Buffer[]) => bytes("fLaC", ...blocks, Buffer.alloc(64));

// --- MP4 (M4A) --------------------------------------------------------------------------------------------------

export const box = (type: string, ...children: (Buffer | string)[]) => {
  const body = bytes(...children);
  return bytes(u32be(8 + body.length), type, body);
};

/** A `data` atom: version 0, 3-byte type code, 4-byte locale, value. */
export const dataAtom = (type: number, value: Buffer) => box("data", u32be(type), u32be(0), value);

export const textItem = (type: string, ...values: string[]) => box(type, ...values.map((v) => dataAtom(1, utf8(v))));

export function trkn(track: number, total: number): Buffer {
  return box("trkn", dataAtom(0, Buffer.from([0, 0, track >> 8, track & 0xff, total >> 8, total & 0xff, 0, 0])));
}

export const freeform = (mean: string, name: string, value: string) =>
  box("----", box("mean", u32be(0), utf8(mean)), box("name", u32be(0), utf8(name)), dataAtom(1, utf8(value)));

const hdlr = () => box("hdlr", u32be(0), u32be(0), "mdir", "appl", Buffer.alloc(9));

/** An M4A with ftyp, mdat and moov › udta › meta › ilst holding `items`. `quickTimeMeta` leaves out meta's version. */
export function m4a(items: Buffer[], { quickTimeMeta = false } = {}): Buffer {
  const meta = box("meta", ...(quickTimeMeta ? [] : [u32be(0)]), hdlr(), box("ilst", ...items));
  return bytes(box("ftyp", "M4A ", u32be(0), "M4A mp42isom"), box("mdat", Buffer.alloc(128)), box("moov", box("udta", meta)));
}

// --- AIFF -------------------------------------------------------------------------------------------------------

export function iffChunk(id: string, body: Buffer): Buffer {
  return bytes(id, u32be(body.length), body, Buffer.alloc(body.length % 2));
}

/** A BMP's file and info headers; a negative height is a top-down BMP. */
export function bmp(width: number, height: number): Buffer {
  const b = Buffer.alloc(54);
  b.write("BM", 0, "latin1");
  b.writeUInt32LE(54, 10);
  b.writeUInt32LE(40, 14);
  b.writeInt32LE(width, 18);
  b.writeInt32LE(height, 22);
  return b;
}

/** A WebP's RIFF header and first chunk: lossy (VP8), lossless (VP8L) or extended (VP8X). */
export function webp(kind: "VP8 " | "VP8L" | "VP8X", width: number, height: number): Buffer {
  const body = Buffer.alloc(20);
  if (kind === "VP8X") {
    body.writeUIntLE(width - 1, 4, 3);
    body.writeUIntLE(height - 1, 7, 3);
  } else if (kind === "VP8L") {
    body[0] = 0x2f; // signature
    body.writeUInt32LE(((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14), 1);
  } else {
    body.set([0, 0, 0, 0x9d, 0x01, 0x2a], 0); // frame tag, start code
    body.writeUInt16LE(width, 6);
    body.writeUInt16LE(height, 8);
  }
  return bytes("RIFF", u32le(4 + 8 + body.length), "WEBP", kind, u32le(body.length), body);
}

/** An RF64 or BW64 WAV: a ds64 chunk with the real data size, and 0xFFFFFFFF in the data chunk's 32-bit size. */
export function rf64(id: "RF64" | "BW64", dataBytes: number, ...after: Buffer[]): Buffer {
  const ds64 = Buffer.alloc(28);
  ds64.writeBigUInt64LE(BigInt(dataBytes), 8);
  const data = bytes("data", u32le(0xffffffff), Buffer.alloc(dataBytes + (dataBytes % 2)));
  return bytes(id, u32le(0xffffffff), "WAVE", riffChunk("ds64", ds64), wavFmt(), data, ...after);
}
