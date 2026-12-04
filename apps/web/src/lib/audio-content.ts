// Does the file's content match its extension? Checked in the browser when a mix is picked (#24), so a renamed or
// mislabelled file gets a friendly message before it uploads, instead of a player that can't play it. Not a security
// boundary: the upload goes straight to storage (ADR 0003), and any file the server accepts is stored as uploaded.
// Pure apart from the reader it's given, so the unit tests feed it byte buffers (unit/audio-content.spec.ts).
import { FORMAT_NAME, FORMATS_TEXT, type UploadExt } from "./upload-rules";
import { isPreview, readAiffFormat, type AiffFormat } from "./pcm-format";

/** Reads `length` bytes at `start` (fewer at the end of the file). */
export type ByteReader = { size: number; read(start: number, length: number): Promise<Uint8Array> };

export type ContentCheck = { ok: true } | { ok: false; error: string };

export const ALAC_ERROR = "This M4A is Apple Lossless. Export it as WAV, FLAC or AIFF, or as AAC.";
export const FLAC_ID3_ERROR =
  "This FLAC has an ID3 tag in front of the audio, which Firefox can't play. Remove the tag or export it again, then upload it.";
export const M4A_NOT_AAC_ERROR = "This M4A has no AAC audio in it. Export it as AAC, or as WAV or FLAC.";

/** A compressed AIFF-C (#305): no FLAC copy can be made from it, so it's refused on pick. */
export function compressedAiffError(compression: string): string {
  return `Compressed AIFF-C (${compression.trim() || "unknown"}) can't be uploaded. Export it as AIFF, WAV or FLAC.`;
}

export function mismatchError(ext: UploadExt): string {
  const name = FORMAT_NAME[ext];
  const article = /^[AEFHILMNORSX]/.test(name) && name !== "FLAC" ? "an" : "a"; // said as letters: an AIFF, an MP3, an M4A
  return `This doesn't look like ${article} ${name} file inside. Export it again as ${FORMATS_TEXT}.`;
}

export function blobReader(file: Blob): ByteReader {
  return {
    size: file.size,
    read: async (start, length) => new Uint8Array(await file.slice(start, start + length).arrayBuffer()),
  };
}

export const ascii = (b: Uint8Array, at: number, n = 4) =>
  at + n <= b.length ? String.fromCharCode(...b.subarray(at, at + n)) : "";

/** An AIFF or AIFF-C (`FORM…AIFF` / `FORM…AIFC`) whose samples the playback copy can read: plain PCM only (#305). */
async function checkAiff(file: ByteReader, ext: "aiff" | "aif"): Promise<ContentCheck> {
  const read = await readAiffFormat(byteBlob(file));
  if (read.ok && read.format.dataBytes > 0) return { ok: true };
  return { ok: false, error: !read.ok && read.compression ? compressedAiffError(read.compression) : mismatchError(ext) };
}

/** One check per extension. */
const CHECKS: Record<UploadExt, (file: ByteReader) => Promise<ContentCheck>> = {
  wav: async (file) => {
    // RF64 and BW64 (64-bit sizes) are WAVs too: some DAWs write them even for small files. They upload without a
    // waveform (the scanner reads RIFF only).
    const b = await file.read(0, 12);
    return ["RIFF", "RF64", "BW64"].includes(ascii(b, 0)) && ascii(b, 8) === "WAVE"
      ? { ok: true }
      : { ok: false, error: mismatchError("wav") };
  },
  flac: async (file) => {
    // The stream must start at byte 0. Some taggers (and C2PA content-credential tools) put an ID3v2 tag in front:
    // Safari and Chrome play that, Firefox can't (#318). The original is stored as uploaded (#170), so we don't strip it.
    if (ascii(await file.read(0, 4), 0) === "fLaC") return { ok: true };
    const at = await afterId3(file);
    if (at > 0 && ascii(await file.read(at, 4), 0) === "fLaC") return { ok: false, error: FLAC_ID3_ERROR };
    return { ok: false, error: mismatchError("flac") };
  },
  mp3: async (file) => {
    const b = await file.read(0, 4);
    // An ID3v2 tag (most MP3s), or straight into an MPEG audio frame.
    return ascii(b, 0, 3) === "ID3" || isMpegFrame(b, 0) ? { ok: true } : { ok: false, error: mismatchError("mp3") };
  },
  aac: async (file) => {
    // ADTS frames, sometimes after an ID3v2 tag (some encoders write one).
    const at = await afterId3(file);
    const b = await file.read(at, 2);
    return isAdtsFrame(b, 0) ? { ok: true } : { ok: false, error: mismatchError("aac") };
  },
  m4a: checkM4a,
  aiff: (file) => checkAiff(file, "aiff"),
  aif: (file) => checkAiff(file, "aif"),
};

/**
 * A Blob-shaped view of a ByteReader (only `size` and `slice(…).arrayBuffer()`), so the AIFF parser shared with the
 * scanner and the encoder can run on the content check's reader.
 */
export function byteBlob(file: ByteReader): Blob {
  const view = (start: number, end: number) => ({
    arrayBuffer: async () => {
      const b = await file.read(start, Math.max(0, end - start));
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
    },
  });
  return { size: file.size, slice: (start = 0, end = file.size) => view(start, Math.min(end, file.size)) } as unknown as Blob;
}

/**
 * The line shown under "Ready to upload" for an AIFF that plays as a 24-bit preview (#305 mockup A), else null: a float
 * or 32-bit integer AIFF. An AIFF of 24 bits or less gets no line (its copy is lossless).
 */
export async function previewNote(ext: UploadExt, file: ByteReader): Promise<string | null> {
  if (ext !== "aiff" && ext !== "aif") return null;
  const read = await readAiffFormat(byteBlob(file));
  if (!read.ok || !isPreview(read.format)) return null;
  return `${aiffDepthName(read.format)} AIFF: listeners will hear a 24-bit preview made from it. Your file is stored as uploaded.`;
}

/** "32-bit float", "64-bit float", "32-bit". */
export const aiffDepthName = (f: Pick<AiffFormat, "kind" | "bits">) => `${f.bits}-bit${f.kind === "float" ? " float" : ""}`;

export async function checkAudioContent(ext: UploadExt, file: ByteReader): Promise<ContentCheck> {
  return CHECKS[ext](file);
}

/** MPEG audio frame header: 11 sync bits, a version other than "reserved", and layer I, II or III (not 0, which is ADTS). */
function isMpegFrame(b: Uint8Array, at: number): boolean {
  if (b.length < at + 2 || b[at] !== 0xff || (b[at + 1] & 0xe0) !== 0xe0) return false;
  const version = (b[at + 1] >> 3) & 3;
  const layer = (b[at + 1] >> 1) & 3;
  return version !== 1 && layer !== 0;
}

/** ADTS header: 12 sync bits, then layer 0. */
function isAdtsFrame(b: Uint8Array, at: number): boolean {
  return b.length >= at + 2 && b[at] === 0xff && (b[at + 1] & 0xf6) === 0xf0;
}

/** Where the audio starts: after an ID3v2 tag (10-byte header, syncsafe size, optional 10-byte footer), else 0. */
export async function afterId3(file: ByteReader): Promise<number> {
  const h = await file.read(0, 10);
  if (h.length < 10 || ascii(h, 0, 3) !== "ID3") return 0;
  const size = ((h[6] & 0x7f) << 21) | ((h[7] & 0x7f) << 14) | ((h[8] & 0x7f) << 7) | (h[9] & 0x7f);
  return 10 + size + (h[5] & 0x10 ? 10 : 0);
}

export type Box = { type: string; start: number; body: number; end: number };

/**
 * The boxes between `start` and `end`. A box is a 4-byte big-endian size and a 4-byte type; size 1 means a 64-bit size
 * follows, size 0 means "to the end". Stops at the first box that doesn't fit, so a truncated file gives what it has.
 */
export async function boxes(file: ByteReader, start: number, end: number): Promise<Box[]> {
  const found: Box[] = [];
  for (let at = start; at + 8 <= end && found.length < 1000; ) {
    const h = await file.read(at, 16);
    if (h.length < 8) break;
    const v = new DataView(h.buffer, h.byteOffset, h.byteLength);
    let size = v.getUint32(0);
    let body = at + 8;
    if (size === 1) {
      if (h.length < 16) break;
      size = Number(v.getBigUint64(8));
      body = at + 16;
    } else if (size === 0) {
      size = end - at;
    }
    if (size < body - at || at + size > end) break;
    found.push({ type: ascii(h, 4), start: at, body, end: at + size });
    at += size;
  }
  return found;
}

const child = async (file: ByteReader, box: Box | undefined, type: string) =>
  box ? (await boxes(file, box.body, box.end)).find((b) => b.type === type) : undefined;

/**
 * The channel count the file's header states, or null if it doesn't say (or the file isn't one we can read). The
 * waveform scan uses it to estimate how much memory decoding takes (ADR 0010): a 5.1 mix decodes to 3× a stereo one.
 * MP3 is at most stereo; WAV is streamed, never decoded whole.
 */
export async function headerChannels(ext: UploadExt, file: ByteReader): Promise<number | null> {
  if (ext === "flac") {
    // fLaC, then the STREAMINFO block (4-byte header): min/max block size (2+2), min/max frame size (3+3), then 20 bits
    // of sample rate and 3 bits of (channels − 1).
    const b = await file.read(0, 22);
    if (b.length < 22 || ascii(b, 0) !== "fLaC" || (b[4] & 0x7f) !== 0) return null;
    return ((b[20] >> 1) & 7) + 1;
  }
  if (ext === "aac") {
    // ADTS: channel configuration is 3 bits across bytes 2 and 3; 0 means "set in the stream" (unknown), 7 is 7.1.
    const b = await file.read(await afterId3(file), 4);
    if (!isAdtsFrame(b, 0) || b.length < 4) return null;
    const config = ((b[2] & 1) << 2) | (b[3] >> 6);
    return config === 0 ? null : config === 7 ? 8 : config;
  }
  if (ext === "m4a") {
    // The sample entry: 6 reserved bytes, data reference index (2), then the sound description's version (2), revision
    // (2), vendor (4) and channel count (2). A QuickTime version 2 description puts 3 there and the real count, 32
    // bits, after sizeOfStructOnly (4) and the float64 sample rate: 40 bytes into the body. The field is informative
    // in ISO MP4, so an encoder could still under-report a multichannel AAC (Claude review of PR #316, accepted).
    const entries = await soundEntries(file);
    if (!entries?.length) return null;
    const counts = await Promise.all(
      entries.map(async (e) => {
        const b = await file.read(e.body + 8, 36);
        if (b.length < 10) return 0;
        const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
        if (v.getUint16(0) === 2) return b.length >= 36 ? v.getUint32(32) : 0;
        return v.getUint16(8);
      }),
    );
    return Math.max(...counts) || null;
  }
  if (ext === "aiff" || ext === "aif") {
    const read = await readAiffFormat(byteBlob(file));
    return read.ok ? read.format.channels : null;
  }
  return null;
}

/** The first sample entry of each sound track (moov › trak › mdia › minf › stbl › stsd), or null if there's no moov. */
export async function soundEntries(file: ByteReader): Promise<Box[] | null> {
  const moov = (await boxes(file, 0, file.size)).find((b) => b.type === "moov");
  if (!moov) return null;
  const entries: Box[] = [];
  for (const trak of (await boxes(file, moov.body, moov.end)).filter((b) => b.type === "trak")) {
    const mdia = await child(file, trak, "mdia");
    const hdlr = await child(file, mdia, "hdlr");
    // hdlr: version/flags (4), pre_defined (4), then the handler type.
    if (!hdlr || ascii(await file.read(hdlr.body + 8, 4), 0) !== "soun") continue;
    const stsd = await child(file, await child(file, await child(file, mdia, "minf"), "stbl"), "stsd");
    if (!stsd) continue;
    // stsd: version/flags (4), entry count (4), then the first sample entry, a box whose type is the codec.
    const [entry] = await boxes(file, stsd.body + 8, stsd.end);
    if (entry) entries.push(entry);
  }
  return entries;
}

/**
 * An MP4 file (`ftyp` first) whose sound tracks hold AAC (`mp4a`), not Apple Lossless (`alac`, decision 2 of #24).
 * The codec is the first sample entry in moov › trak › mdia › minf › stbl › stsd. moov can be at the end of the file
 * (encoders that don't "fast start"), so the top-level boxes are walked, reading only their headers.
 */
async function checkM4a(file: ByteReader): Promise<ContentCheck> {
  const head = await file.read(0, 8);
  if (ascii(head, 4) !== "ftyp") return { ok: false, error: mismatchError("m4a") };
  const entries = await soundEntries(file);
  if (!entries) return { ok: false, error: mismatchError("m4a") };
  const codecs = entries.map((e) => e.type);
  if (codecs.includes("alac")) return { ok: false, error: ALAC_ERROR };
  if (!codecs.includes("mp4a")) return { ok: false, error: M4A_NOT_AAC_ERROR };
  return { ok: true };
}
