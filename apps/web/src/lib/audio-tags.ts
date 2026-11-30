// Reads an audio file's embedded tags in the browser (#327): Blob in, plain fields out. #253 shows them and prefills
// the upload forms from them; the drop stories (#328, #329) use them too. Our own parser rather than a library: it
// reuses the IFF chunk walker (pcm-format.ts) and MP4 box walker (audio-content.ts) we already have, it needs the raw
// bytes of RIFF INFO values for the encoding rule below, and it's a few KB instead of a dependency.
//
// - WAV (and RF64/BW64): an `id3 `/`ID3 ` chunk (anywhere, often after the audio) and RIFF `LIST/INFO`. ID3 wins where both say.
// - AIFF / AIFF-C: an `ID3 ` chunk.
// - MP3 (and AAC, FLAC) with an ID3v2 tag in front: ID3v2.2, 2.3 and 2.4. ISRC also from a TXXX frame named "ISRC".
// - FLAC: Vorbis comments and PICTURE blocks.
// - M4A: moov › udta › meta › ilst atoms, plus the iTunes `----` ISRC atom.
//
// Values come back exactly as stored: no trimming, no reformatting, no validation (an invalid ISRC comes through as
// it is). The only changes: trailing NULs are dropped, several values for one field are joined with "; ", an M4A track
// number (stored as two integers) is written "n" or "n/total", and every value is capped at MAX_TEXT_CHARS. ID3,
// Vorbis and MP4 declare their encoding and are decoded as declared. RIFF INFO declares none: see riffInfoText().
//
// Only the header regions are read (Blob.slice): chunk and frame headers, text bodies up to the cap, and the first
// bytes of embedded artwork (its format and pixel size), never the audio or the whole picture. Tag text is untrusted:
// callers render it as text, never as HTML. Never throws: a file it can't read gives {}.
// Unit tests: unit/audio-tags.spec.ts.
import { afterId3, blobReader, boxes, type Box, type ByteReader } from "./audio-content";
import { chunks, tag, type Read } from "./pcm-format";

export type Artwork = {
  /** JPEG, PNG, GIF, WebP or BMP, read from the image bytes; otherwise the MIME type the tag declares, or "unknown". */
  format: string;
  /** Pixel size from the image header, or (FLAC) as the block declares it; null if neither says. */
  width: number | null;
  height: number | null;
  /** Size of the embedded image. */
  bytes: number;
};

export type AudioTags = {
  title?: string;
  artist?: string;
  album?: string;
  albumArtist?: string;
  /** As stored, e.g. "3" or "3/12". */
  trackNumber?: string;
  date?: string;
  genre?: string;
  isrc?: string;
  composer?: string;
  copyright?: string;
  /** The front cover if the file marks one, else the first picture. */
  artwork?: Artwork;
};

type TextField = Exclude<keyof AudioTags, "artwork">;

/** Longest value returned, in characters. Longer values are cut (a real title is far shorter). */
export const MAX_TEXT_CHARS = 1000;
/** Bytes read for one text value: enough for MAX_TEXT_CHARS in any encoding (UTF-8 and UTF-16 use at most 4). */
const MAX_TEXT_BYTES = MAX_TEXT_CHARS * 4 + 8;
/** An ID3 tag (v2.2/2.3) or frame (v2.4) that is unsynchronised must be read whole to undo it; past this, it's skipped. */
const MAX_UNSYNC_BYTES = 16 * 1024 * 1024;
/** Bytes read from the start of a picture frame for its MIME type, picture type and description. */
const PICTURE_HEAD_BYTES = 4096;
/** Upper bounds on each loop over frames, blocks, comments, boxes and JPEG segments. */
const MAX_ITEMS = 1000;
/**
 * Reads of the file allowed per call, shared by every loop: nested loops' caps multiply (1000 ilst items × 1000 atoms),
 * so this is what keeps a hostile file from stalling the page. Real files take tens of reads.
 */
export const MAX_READS = 4096;

class ReadBudgetSpent extends Error {}

/** The file's bytes, at most MAX_READS slices of it; past that, every read throws and the call gives {}. */
function budgeted(file: Blob): ByteReader {
  const r = blobReader(file);
  let reads = 0;
  return {
    size: r.size,
    read: (start, length) => {
      if (++reads > MAX_READS) throw new ReadBudgetSpent(`more than ${MAX_READS} reads`);
      return r.read(start, length);
    },
  };
}

export async function readAudioTags(file: Blob): Promise<AudioTags> {
  try {
    const bytes = budgeted(file);
    const head = await bytes.read(0, 12);
    const id = ascii(head, 0, 4);
    // RF64 and BW64 are WAVs with 64-bit sizes (some DAWs write them even for small files); uploads accept them.
    if (["RIFF", "RF64", "BW64"].includes(id) && ascii(head, 8, 4) === "WAVE") return await readWav(bytes);
    if (id === "FORM" && (ascii(head, 8, 4) === "AIFF" || ascii(head, 8, 4) === "AIFC")) return await readAiff(bytes);
    if (ascii(head, 4, 4) === "ftyp") return await readMp4(bytes);
    if (ascii(head, 0, 3) === "ID3") {
      const id3 = await readId3(bytes, 0);
      // An ID3 tag in front of a FLAC: the Vorbis comments are the FLAC's own tags, so they win.
      const start = await afterId3(bytes);
      if (ascii(await bytes.read(start, 4), 0, 4) === "fLaC") return merge(await readFlac(bytes, start), id3);
      return id3;
    }
    if (id === "fLaC") return await readFlac(bytes, 0);
    return {};
  } catch (e) {
    // A file that spends the read budget is not worth a warning; anything else is a bug worth seeing.
    if (!(e instanceof ReadBudgetSpent)) console.warn("couldn't read the file's tags", e);
    return {};
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Shared helpers

const ascii = (b: Uint8Array, at: number, n: number) =>
  at + n <= b.length ? String.fromCharCode(...b.subarray(at, at + n)) : "";

const memoryReader = (bytes: Uint8Array): ByteReader => ({
  size: bytes.length,
  read: async (start, length) => bytes.subarray(Math.max(0, start), Math.max(0, Math.min(start + length, bytes.length))),
});

/** A window of another reader: offsets from `start`, at most `size` bytes. */
const subReader = (r: ByteReader, start: number, size: number): ByteReader => ({
  size,
  read: (at, length) => r.read(start + at, Math.max(0, Math.min(length, size - at))),
});

/** The first MAX_TEXT_CHARS characters, never splitting a surrogate pair. */
function cap(s: string): string {
  if (s.length <= MAX_TEXT_CHARS) return s;
  return Array.from(s).slice(0, MAX_TEXT_CHARS).join("");
}

/** Several stored values as one: empties dropped, joined with "; ", capped. Undefined if nothing is left. */
function joined(values: string[]): string | undefined {
  const kept = values.filter((v) => v !== "");
  return kept.length ? cap(kept.join("; ")) : undefined;
}

/** Fields from `a`, then any `b` has that `a` doesn't. */
function merge(a: AudioTags, b: AudioTags): AudioTags {
  return { ...b, ...a };
}

/** Adds `value` to `field` unless a value is already there (the first frame or atom of a kind wins). */
function put(tags: AudioTags, field: TextField, value: string | undefined) {
  if (value !== undefined && tags[field] === undefined) tags[field] = value;
}

const utf8 = new TextDecoder("utf-8");
const latin1 = (b: Uint8Array) => String.fromCharCode(...b); // ISO-8859-1: every byte is the code point
const decodeUtf16 = (b: Uint8Array, bigEndian: boolean) =>
  new TextDecoder(bigEndian ? "utf-16be" : "utf-16le").decode(b.subarray(0, b.length - (b.length % 2)));

// ---------------------------------------------------------------------------------------------------------------
// Artwork

/**
 * The format and pixel size of an embedded image, from its first bytes (`r` covers just the image). JPEG's size sits
 * in its SOF segment, after any EXIF or ICC segments, so its segment headers are walked one by one.
 */
export async function imageInfo(r: ByteReader, declared: string): Promise<Artwork> {
  const b = await r.read(0, 32);
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const art = (format: string, width: number | null = null, height: number | null = null): Artwork => ({
    format,
    width,
    height,
    bytes: r.size,
  });
  if (b.length >= 24 && ascii(b, 1, 3) === "PNG" && b[0] === 0x89) return art("PNG", v.getUint32(16), v.getUint32(20));
  if (b.length >= 10 && ascii(b, 0, 4) === "GIF8") return art("GIF", v.getUint16(6, true), v.getUint16(8, true));
  if (b.length >= 26 && ascii(b, 0, 2) === "BM") return art("BMP", v.getInt32(18, true), Math.abs(v.getInt32(22, true)));
  if (b.length >= 16 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") {
    const kind = ascii(b, 12, 4);
    const u24 = (at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);
    if (kind === "VP8X" && b.length >= 30) return art("WebP", u24(24) + 1, u24(27) + 1);
    if (kind === "VP8L" && b.length >= 25) {
      const bits = v.getUint32(21, true);
      return art("WebP", (bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1);
    }
    if (kind === "VP8 " && b.length >= 30) return art("WebP", v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff);
    return art("WebP");
  }
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    const size = await jpegSize(r);
    return size ? art("JPEG", size.width, size.height) : art("JPEG");
  }
  return art(cap(declared) || "unknown");
}

/** SOF0–SOF15 except DHT (C4), JPG (C8) and DAC (CC): the frame header with the image's height and width. */
const isSof = (m: number) => m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;

async function jpegSize(r: ByteReader): Promise<{ width: number; height: number } | null> {
  let at = 2;
  for (let n = 0; n < MAX_ITEMS && at + 4 <= r.size; n++) {
    const h = await r.read(at, 9);
    if (h.length < 4 || h[0] !== 0xff) return null;
    const marker = h[1];
    if (marker === 0xff) {
      at += 1; // fill byte
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      at += 2; // standalone markers have no length
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null; // end of image, or start of scan with no frame header
    if (isSof(marker)) {
      if (h.length < 9) return null;
      return { height: (h[5] << 8) | h[6], width: (h[7] << 8) | h[8] };
    }
    at += 2 + ((h[2] << 8) | h[3]);
  }
  return null;
}

/** ID3 picture type 3 and FLAC's are both "Cover (front)". */
const FRONT_COVER = 3;

type Picture = { type: number; read: () => Promise<Artwork | null> };

async function pickArtwork(pictures: Picture[]): Promise<Artwork | undefined> {
  const pick = pictures.find((p) => p.type === FRONT_COVER) ?? pictures[0];
  return (await pick?.read()) ?? undefined;
}

// ---------------------------------------------------------------------------------------------------------------
// ID3v2 (MP3, AAC, FLAC with a tag in front, and inside WAV and AIFF chunks)

/** ID3v2.3/2.4 frame ids, then their 3-character v2.2 equivalents. Date: TDRC (2.4), else TYER (2.3), TYE (2.2). */
const ID3_FIELDS: Record<string, TextField> = {
  TIT2: "title",
  TPE1: "artist",
  TALB: "album",
  TPE2: "albumArtist",
  TRCK: "trackNumber",
  TDRC: "date",
  TYER: "date",
  TCON: "genre",
  TSRC: "isrc",
  TCOM: "composer",
  TCOP: "copyright",
  TT2: "title",
  TP1: "artist",
  TAL: "album",
  TP2: "albumArtist",
  TRK: "trackNumber",
  TYE: "date",
  TCO: "genre",
  TRC: "isrc",
  TCM: "composer",
  TCR: "copyright",
};
/**
 * User-defined text frames (TXXX, v2.2 TXX) whose description names a field we read, matched ignoring case. Taggers and
 * stores write ISRC this way (ffmpeg, and the store-bought AIFFs RG tested #253 with). The standard frame (TSRC) wins.
 */
const ID3_USER_FIELDS: Record<string, TextField> = { ISRC: "isrc" };
/** TDRC wins over TYER when a tag has both, whichever comes first. */
const ID3_PREFERRED = new Set(["TDRC"]);

const syncsafe = (b: Uint8Array, at: number) =>
  ((b[at] & 0x7f) << 21) | ((b[at + 1] & 0x7f) << 14) | ((b[at + 2] & 0x7f) << 7) | (b[at + 3] & 0x7f);

/** Undoes unsynchronisation: every 0xFF 0x00 pair becomes 0xFF. */
export function unsynchronise(b: Uint8Array): Uint8Array {
  const out = new Uint8Array(b.length);
  let n = 0;
  for (let i = 0; i < b.length; i++) {
    out[n++] = b[i];
    if (b[i] === 0xff && b[i + 1] === 0x00) i++;
  }
  return out.subarray(0, n);
}

/**
 * An ID3v2 tag starting at `start` of `file` (or of the chunk `file` is a window of). Frames are walked by their
 * headers; only text frames (up to the cap) and the heads of picture frames are read. Compressed or encrypted frames
 * are skipped. A frame that runs past the tag, or a broken frame id, ends the walk with what was read so far.
 */
async function readId3(file: ByteReader, start: number): Promise<AudioTags> {
  const h = await file.read(start, 10);
  if (h.length < 10 || ascii(h, 0, 3) !== "ID3") return {};
  const version = h[3];
  const flags = h[5];
  if (version < 2 || version > 4) return {};
  if (version === 2 && flags & 0x40) return {}; // v2.2 "compression": never defined, so unreadable
  const size = Math.min(syncsafe(h, 6), Math.max(0, file.size - start - 10));

  let r = subReader(file, start + 10, size);
  const tagUnsync = (flags & 0x80) !== 0;
  if (tagUnsync && version < 4) {
    // v2.2/2.3 unsynchronise the whole tag, frame headers included: undo it first, then parse from memory.
    if (size > MAX_UNSYNC_BYTES) return {};
    r = memoryReader(unsynchronise(await r.read(0, size)));
  }

  let at = 0;
  if (version >= 3 && flags & 0x40) {
    // Extended header: v2.3's size excludes its own 4 bytes, v2.4's (syncsafe) includes them.
    const e = await r.read(0, 4);
    if (e.length < 4) return {};
    at = version === 3 ? 4 + new DataView(e.buffer, e.byteOffset).getUint32(0) : syncsafe(e, 0);
  }

  const headerBytes = version === 2 ? 6 : 10;
  const idBytes = version === 2 ? 3 : 4;
  const tags: AudioTags = {};
  const pictures: Picture[] = [];
  const preferred = new Set<TextField>();
  const fromUser: AudioTags = {};

  for (let n = 0; n < MAX_ITEMS && at + headerBytes <= r.size; n++) {
    const fh = await r.read(at, headerBytes);
    if (fh.length < headerBytes) break;
    const id = ascii(fh, 0, idBytes);
    if (!/^[A-Z0-9]+$/.test(id)) break; // padding (zeros) or garbage
    const frameSize =
      version === 2
        ? (fh[3] << 16) | (fh[4] << 8) | fh[5]
        : version === 4
          ? syncsafe(fh, 4)
          : new DataView(fh.buffer, fh.byteOffset).getUint32(4);
    const bodyAt = at + headerBytes;
    if (bodyAt + frameSize > r.size) break;
    at = bodyAt + frameSize;

    const format = version === 2 ? 0 : fh[9];
    const field = ID3_FIELDS[id];
    const isPicture = id === "APIC" || id === "PIC";
    const isUser = id === "TXXX" || id === "TXX";
    if (!field && !isPicture && !isUser) continue;

    // Frame format flags: v2.3 0x80 compressed, 0x40 encrypted, 0x20 grouping byte; v2.4 0x40 grouping byte,
    // 0x08 compressed, 0x04 encrypted, 0x02 unsynchronised, 0x01 data length indicator (4 bytes).
    let skip = 0;
    let unsync = false;
    if (version === 3) {
      if (format & 0xc0) continue;
      if (format & 0x20) skip = 1;
    } else if (version === 4) {
      if (format & 0x0c) continue;
      if (format & 0x40) skip += 1;
      if (format & 0x01) skip += 4;
      unsync = (format & 0x02) !== 0 || tagUnsync;
    }
    if (skip > frameSize) continue;

    let body = subReader(r, bodyAt + skip, frameSize - skip);
    if (unsync) {
      if (body.size > MAX_UNSYNC_BYTES) continue;
      body = memoryReader(unsynchronise(await body.read(0, body.size)));
    }

    if (isUser) {
      // Encoding, description, then the value(s).
      const [description, ...rest] = id3Strings(await body.read(0, 1 + MAX_TEXT_BYTES)) ?? [];
      const userField = description === undefined ? undefined : ID3_USER_FIELDS[description.toUpperCase()];
      if (userField) put(fromUser, userField, joined(rest));
    } else if (field) {
      const value = id3Text(await body.read(0, 1 + MAX_TEXT_BYTES));
      if (value === undefined) continue;
      if (ID3_PREFERRED.has(id)) {
        tags[field] = value;
        preferred.add(field);
      } else if (!preferred.has(field)) {
        put(tags, field, value);
      }
    } else {
      const picture = await id3Picture(body, version === 2);
      if (picture) pictures.push(picture);
    }
  }
  for (const [k, v] of Object.entries(fromUser) as [TextField, string][]) put(tags, k, v);
  const artwork = await pickArtwork(pictures);
  if (artwork) tags.artwork = artwork;
  return tags;
}

/** NUL-terminated string lengths: 1 byte for Latin-1/UTF-8, 2 (at an even offset) for UTF-16. */
const nulWidth = (encoding: number) => (encoding === 1 || encoding === 2 ? 2 : 1);

function indexOfNul(b: Uint8Array, from: number, width: number): number {
  for (let i = from; i + width <= b.length; i += width) {
    if (b[i] === 0 && (width === 1 || b[i + 1] === 0)) return i;
  }
  return -1;
}

/** One string in an ID3 text encoding: 0 ISO-8859-1, 1 UTF-16 with BOM, 2 UTF-16BE, 3 UTF-8. */
function id3String(b: Uint8Array, encoding: number): string {
  switch (encoding) {
    case 0:
      return latin1(b);
    case 1: {
      // Each string has its own BOM. None is against the spec; little-endian is what writers mean then.
      if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) return decodeUtf16(b.subarray(2), true);
      if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return decodeUtf16(b.subarray(2), false);
      return decodeUtf16(b, false);
    }
    case 2:
      return decodeUtf16(b, true);
    default:
      return utf8.decode(b);
  }
}

/** A text frame's body: an encoding byte, then one or more NUL-separated strings (v2.4 allows several). */
export function id3Text(body: Uint8Array): string | undefined {
  const values = id3Strings(body);
  return values && joined(values);
}

/** A text frame body's strings, as stored (empty ones too); undefined for an empty body or an unknown encoding. */
function id3Strings(body: Uint8Array): string[] | undefined {
  if (body.length < 1) return undefined;
  const encoding = body[0];
  if (encoding > 3) return undefined;
  const width = nulWidth(encoding);
  const values: string[] = [];
  for (let at = 1; at < body.length && values.length < MAX_ITEMS; ) {
    const end = indexOfNul(body, at, width);
    values.push(id3String(body.subarray(at, end === -1 ? body.length : end), encoding));
    if (end === -1) break;
    at = end + width;
  }
  return values;
}

/**
 * APIC (v2.3/2.4): encoding, MIME type (Latin-1, NUL-terminated), picture type, description, image.
 * PIC (v2.2): encoding, a 3-character format ("JPG", "PNG"), picture type, description, image.
 */
async function id3Picture(body: ByteReader, v22: boolean): Promise<Picture | null> {
  const b = await body.read(0, PICTURE_HEAD_BYTES);
  if (b.length < 4) return null;
  const encoding = b[0];
  if (encoding > 3) return null;
  let at = 1;
  let declared: string;
  if (v22) {
    declared = ascii(b, 1, 3);
    at = 4;
  } else {
    const end = indexOfNul(b, 1, 1);
    if (end === -1) return null;
    declared = latin1(b.subarray(1, end));
    at = end + 1;
  }
  const type = b[at++];
  const descEnd = indexOfNul(b, at, nulWidth(encoding));
  // A description longer than we read: we can't tell where the image starts, so no artwork from this frame.
  if (type === undefined || descEnd === -1) return null;
  const imageAt = descEnd + nulWidth(encoding);
  return { type, read: () => imageInfo(subReader(body, imageAt, body.size - imageAt), declared) };
}

// ---------------------------------------------------------------------------------------------------------------
// WAV and AIFF: IFF chunks, walked with pcm-format's chunk walker (no second walker, #327)

/** RIFF INFO ids (no album artist id exists). `ISRC` there means "source", not the recording code, so it isn't read. */
const RIFF_INFO_FIELDS: Record<string, TextField> = {
  INAM: "title",
  IART: "artist",
  IPRD: "album",
  ITRK: "trackNumber",
  IPRT: "trackNumber",
  ICRD: "date",
  IGNR: "genre",
  IMUS: "composer",
  ICOP: "copyright",
};

/** pcm-format's chunk walker reads DataViews; this gives it the same budgeted reader. */
const dataViews = (r: ByteReader): Read => async (start, length) => {
  const b = await r.read(start, length);
  return new DataView(b.buffer, b.byteOffset, b.byteLength);
};

/** RF64/BW64 put 0xFFFFFFFF in a 32-bit size and the real one in `ds64`: RIFF size (8), data size (8), sample count (8). */
const PLACEHOLDER = 0xffffffff;

async function readWav(file: ByteReader): Promise<AudioTags> {
  const read = dataViews(file);
  let id3: AudioTags = {};
  const info: AudioTags = {};
  let dataSize: number | null = null;
  // One walk, or two when an RF64 data chunk's placeholder size has to be stepped over with ds64's real size.
  for (let start: number | null = 12, walks = 0; start !== null && walks < 2; walks++) {
    const from: number = start;
    start = null;
    for await (const { id, size, body } of chunks(read, from, file.size, true)) {
      const end = Math.min(body + size, file.size);
      if (id === "ds64") {
        const d = await read(body, 16);
        if (d.byteLength >= 16) dataSize = Number(d.getBigUint64(8, true));
      } else if (id === "data" && size === PLACEHOLDER) {
        if (dataSize !== null) start = body + dataSize + (dataSize % 2);
        break;
      } else if (id === "id3 " || id === "ID3 ") {
        if (Object.keys(id3).length === 0) id3 = await readId3(subReader(file, body, end - body), 0);
      } else if (id === "LIST" && tag(await read(body, 4), 0) === "INFO") {
        for await (const sub of chunks(read, body + 4, end, true)) {
          const field = RIFF_INFO_FIELDS[sub.id];
          if (!field) continue;
          const raw = await file.read(sub.body, Math.min(sub.size, MAX_TEXT_BYTES, Math.max(0, end - sub.body)));
          put(info, field, riffInfoText(raw));
        }
      }
    }
  }
  return merge(id3, info);
}

async function readAiff(file: ByteReader): Promise<AudioTags> {
  for await (const { id, size, body } of chunks(dataViews(file), 12, file.size, false)) {
    if (id === "ID3 " || id === "id3 ") return readId3(subReader(file, body, Math.min(size, file.size - body)), 0);
  }
  return {};
}

const strict = (label: string) => {
  try {
    return new TextDecoder(label, { fatal: true });
  } catch {
    return null; // a runtime without Shift-JIS just doesn't try it
  }
};
const utf8Strict = strict("utf-8");
const shiftJis = strict("shift_jis");
const windows1252 = new TextDecoder("windows-1252");

/** C0 controls other than tab/newline, DEL, C1 controls, private use (Shift-JIS user-defined bytes) or U+FFFD: not this encoding. */
const IMPLAUSIBLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ue000-\uf8ff\ufffd]/;

/**
 * A RIFF INFO value, which declares no encoding. Trailing NULs are dropped. Plain ASCII is returned as is. Valid UTF-8
 * wins next (RG, 2026-11-30): it's what ffmpeg and modern DAWs write, and Windows-1252 or Shift-JIS text is almost
 * never valid UTF-8 by chance. Otherwise it's decoded as Windows-1252 (a superset of Latin-1 for text) and Shift-JIS;
 * a decoding that fails or gives control characters doesn't count. If exactly one text is left, that's the value; if
 * both give different plausible text (or neither is plausible), the value is left out rather than shown garbled (#253).
 */
export function riffInfoText(raw: Uint8Array): string | undefined {
  let end = raw.length;
  while (end > 0 && raw[end - 1] === 0) end--;
  const b = raw.subarray(0, end);
  if (b.length === 0) return undefined;
  if (b.every((x) => x < 0x80)) return cap(latin1(b));
  const decode = (d: TextDecoder | null) => {
    try {
      return d?.decode(b);
    } catch {
      return undefined; // not valid in this encoding
    }
  };
  const asUtf8 = decode(utf8Strict);
  if (asUtf8 !== undefined && !IMPLAUSIBLE.test(asUtf8)) return cap(asUtf8);
  const texts = new Set<string>();
  const asShiftJis = decode(shiftJis);
  if (asShiftJis !== undefined) texts.add(asShiftJis);
  // Windows-1252 maps every byte (its 5 unassigned ones to C1 controls, which the plausibility check then drops).
  texts.add(windows1252.decode(b));
  const plausible = [...texts].filter((t) => !IMPLAUSIBLE.test(t));
  return plausible.length === 1 ? cap(plausible[0]) : undefined;
}

// ---------------------------------------------------------------------------------------------------------------
// FLAC: metadata blocks after `fLaC`

const VORBIS_FIELDS: Record<string, TextField> = {
  TITLE: "title",
  ARTIST: "artist",
  ALBUM: "album",
  ALBUMARTIST: "albumArtist",
  "ALBUM ARTIST": "albumArtist",
  TRACKNUMBER: "trackNumber",
  DATE: "date",
  GENRE: "genre",
  ISRC: "isrc",
  COMPOSER: "composer",
  COPYRIGHT: "copyright",
};
/** Longest Vorbis field name we look for, plus "=". */
const VORBIS_KEY_BYTES = 13;

async function readFlac(file: ByteReader, start: number): Promise<AudioTags> {
  const values = new Map<TextField, string[]>();
  const pictures: Picture[] = [];
  let at = start + 4;
  for (let n = 0; n < MAX_ITEMS; n++) {
    const h = await file.read(at, 4);
    if (h.length < 4) break;
    const last = (h[0] & 0x80) !== 0;
    const type = h[0] & 0x7f;
    const size = (h[1] << 16) | (h[2] << 8) | h[3];
    const body = subReader(file, at + 4, Math.min(size, Math.max(0, file.size - at - 4)));
    if (type === 4) await vorbisComments(body, values);
    else if (type === 6) {
      const picture = await flacPicture(body);
      if (picture) pictures.push(picture);
    } else if (type === 127) break; // invalid
    if (last) break;
    at += 4 + size;
  }
  const tags: AudioTags = {};
  for (const [field, list] of values) put(tags, field, joined(list));
  const artwork = await pickArtwork(pictures);
  if (artwork) tags.artwork = artwork;
  return tags;
}

/** VORBIS_COMMENT: little-endian vendor length and vendor, a count, then each `length, KEY=value` in UTF-8. */
async function vorbisComments(r: ByteReader, into: Map<TextField, string[]>) {
  const u32 = async (at: number) => {
    const b = await r.read(at, 4);
    return b.length < 4 ? null : new DataView(b.buffer, b.byteOffset).getUint32(0, true);
  };
  const vendor = await u32(0);
  if (vendor === null) return;
  let at = 4 + vendor;
  const count = await u32(at);
  if (count === null) return;
  at += 4;
  for (let i = 0; i < Math.min(count, MAX_ITEMS); i++) {
    const length = await u32(at);
    if (length === null || at + 4 + length > r.size) return;
    const start = at + 4;
    at = start + length;
    const head = await r.read(start, Math.min(length, VORBIS_KEY_BYTES));
    const eq = head.indexOf(0x3d); // "="
    if (eq < 1) continue;
    const field = VORBIS_FIELDS[ascii(head, 0, eq).toUpperCase()];
    if (!field) continue;
    const value = utf8.decode(await r.read(start + eq + 1, Math.min(length - eq - 1, MAX_TEXT_BYTES)));
    const list = into.get(field) ?? [];
    list.push(value);
    into.set(field, list);
  }
}

/** PICTURE: big-endian type, MIME (length + bytes), description (length + UTF-8), width, height, depth, colours, data. */
async function flacPicture(r: ByteReader): Promise<Picture | null> {
  const b = await r.read(0, 8);
  if (b.length < 8) return null;
  const v = new DataView(b.buffer, b.byteOffset);
  const type = v.getUint32(0);
  const mimeLength = v.getUint32(4);
  const mime = latin1(await r.read(8, Math.min(mimeLength, 256)));
  let at = 8 + mimeLength;
  const d = await r.read(at, 4);
  if (d.length < 4) return null;
  at += 4 + new DataView(d.buffer, d.byteOffset).getUint32(0);
  const f = await r.read(at, 20);
  if (f.length < 20) return null;
  const fv = new DataView(f.buffer, f.byteOffset);
  const declaredWidth = fv.getUint32(0);
  const declaredHeight = fv.getUint32(4);
  const length = fv.getUint32(16);
  const dataAt = at + 20;
  return {
    type,
    read: async () => {
      const art = await imageInfo(subReader(r, dataAt, Math.min(length, Math.max(0, r.size - dataAt))), mime);
      return {
        ...art,
        width: art.width ?? (declaredWidth || null),
        height: art.height ?? (declaredHeight || null),
      };
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// M4A: moov › udta › meta › ilst

const MP4_FIELDS: Record<string, TextField> = {
  "\u00a9nam": "title",
  "\u00a9ART": "artist",
  "\u00a9alb": "album",
  aART: "albumArtist",
  trkn: "trackNumber",
  "\u00a9day": "date",
  "\u00a9gen": "genre",
  "\u00a9wrt": "composer",
  cprt: "copyright",
};

/** `data` atom type codes: 1 UTF-8, 2 UTF-16BE; 0 is "implicit" (binary, e.g. trkn); 13/14/27 are JPEG/PNG/BMP. */
const MP4_IMAGE: Record<number, string> = { 13: "image/jpeg", 14: "image/png", 27: "image/bmp" };

const childBox = async (file: ByteReader, box: Box | undefined, type: string) =>
  box ? (await boxes(file, box.body, box.end)).find((b) => b.type === type) : undefined;

async function readMp4(file: ByteReader): Promise<AudioTags> {
  const moov = (await boxes(file, 0, file.size)).find((b) => b.type === "moov");
  const meta = await childBox(file, await childBox(file, moov, "udta"), "meta");
  if (!meta) return {};
  // ISO meta is a full box (4 bytes of version/flags before its children); QuickTime's isn't. Tell by where hdlr is.
  const probe = await file.read(meta.body, 8);
  const metaBody = ascii(probe, 4, 4) === "hdlr" ? meta.body : meta.body + 4;
  const ilst = (await boxes(file, metaBody, meta.end)).find((b) => b.type === "ilst");
  if (!ilst) return {};

  const tags: AudioTags = {};
  const pictures: Picture[] = [];
  for (const item of (await boxes(file, ilst.body, ilst.end)).slice(0, MAX_ITEMS)) {
    const children = await boxes(file, item.body, item.end);
    const data = children.filter((c) => c.type === "data");
    let field: TextField | undefined = MP4_FIELDS[item.type];
    if (item.type === "----") {
      // Freeform: mean (reverse DNS), name, data. ISRC is com.apple.iTunes:ISRC.
      const text = async (type: string) => {
        const box = children.find((c) => c.type === type);
        return box ? utf8.decode(await file.read(box.body + 4, Math.min(box.end - box.body - 4, 64))) : "";
      };
      if ((await text("mean")) === "com.apple.iTunes" && (await text("name")).toUpperCase() === "ISRC") field = "isrc";
    }
    if (item.type === "covr") {
      for (const d of data) {
        const h = await file.read(d.body, 8);
        if (h.length < 8) continue;
        const declared = MP4_IMAGE[(h[1] << 16) | (h[2] << 8) | h[3]] ?? "";
        const image = subReader(file, d.body + 8, d.end - d.body - 8);
        pictures.push({ type: pictures.length === 0 ? FRONT_COVER : 0, read: () => imageInfo(image, declared) });
      }
      continue;
    }
    if (!field) continue;
    const values: string[] = [];
    for (const d of data.slice(0, MAX_ITEMS)) {
      const b = await file.read(d.body, 8 + Math.min(d.end - d.body - 8, MAX_TEXT_BYTES));
      if (b.length < 8) continue;
      const type = (b[1] << 16) | (b[2] << 8) | b[3];
      const value = b.subarray(8);
      if (item.type === "trkn") {
        // reserved (2), track (2), total (2), reserved (2)
        if (value.length < 4) continue;
        const track = (value[2] << 8) | value[3];
        const total = value.length >= 6 ? (value[4] << 8) | value[5] : 0;
        values.push(total ? `${track}/${total}` : `${track}`);
      } else if (type === 1) values.push(utf8.decode(value));
      else if (type === 2) values.push(decodeUtf16(value, true));
    }
    put(tags, field, joined(values));
  }
  const artwork = await pickArtwork(pictures);
  if (artwork) tags.artwork = artwork;
  return tags;
}
