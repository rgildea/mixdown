// The content check run when a mix is picked (#24): its first bytes must match its extension, and an M4A must hold AAC,
// not Apple Lossless. Real files are the generated E2E fixtures (tones, not music); edge cases are built by hand.
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  ALAC_ERROR,
  M4A_NOT_AAC_ERROR,
  checkAudioContent,
  FLAC_ID3_ERROR,
  compressedAiffError,
  headerChannels,
  previewNote,
  mismatchError,
  type ByteReader,
} from "../src/lib/audio-content";
import type { UploadExt } from "../src/lib/upload-rules";

const fixture = (name: string) => readFileSync(path.join(__dirname, "..", "e2e", "fixtures", name));

/** A reader over a buffer that records every read, so tests can check the walk doesn't read whole files. */
function reader(buf: Buffer, reads: number[] = []): ByteReader {
  return {
    size: buf.length,
    read: async (start, length) => {
      reads.push(length);
      return new Uint8Array(buf.subarray(start, start + length));
    },
  };
}
const check = (ext: UploadExt, buf: Buffer) => checkAudioContent(ext, reader(buf));
const OK = { ok: true };

/** An MP4 box: 4-byte size, 4-byte type, body. */
function box(type: string, ...body: Buffer[]): Buffer {
  const b = Buffer.concat(body);
  const h = Buffer.alloc(8);
  h.writeUInt32BE(8 + b.length, 0);
  h.write(type, 4, "latin1");
  return Buffer.concat([h, b]);
}
/** A sound (or other) track whose first sample entry is `codec`. */
function trak(codec: string, handler = "soun"): Buffer {
  const hdlr = box("hdlr", Buffer.alloc(8), Buffer.from(handler, "latin1"), Buffer.alloc(12));
  const stsd = box("stsd", Buffer.from([0, 0, 0, 0, 0, 0, 0, 1]), box(codec, Buffer.alloc(28)));
  return box("trak", box("tkhd", Buffer.alloc(84)), box("mdia", box("mdhd", Buffer.alloc(24)), hdlr, box("minf", box("stbl", stsd))));
}
const ftyp = box("ftyp", Buffer.from("M4A \0\0\0\0M4A mp42isom", "latin1"));

test("real WAV, FLAC, MP3, AAC and M4A files pass", async () => {
  const wav = Buffer.alloc(44);
  wav.write("RIFF", 0); wav.writeUInt32LE(36, 4); wav.write("WAVE", 8);
  expect(await check("wav", wav)).toEqual(OK);
  expect(await check("flac", fixture("tone-5s.flac"))).toEqual(OK);
  expect(await check("mp3", fixture("tone-5s.mp3"))).toEqual(OK);
  expect(await check("aac", fixture("tone-5s.aac"))).toEqual(OK);
  expect(await check("m4a", fixture("tone-5s.m4a"))).toEqual(OK);
});

test("a file whose content is another format is refused, with the extension's name", async () => {
  const cases: [UploadExt, string][] = [
    ["wav", "tone-5s.flac"],
    ["flac", "tone-5s.m4a"],
    ["mp3", "tone-5s.flac"],
    ["mp3", "tone-5s.m4a"],
    ["aac", "tone-5s.m4a"],
    ["aac", "tone-5s.flac"],
    ["m4a", "tone-5s.aac"],
    ["m4a", "tone-5s.mp3"],
  ];
  for (const [ext, name] of cases) {
    expect(await check(ext, fixture(name)), `${name} as .${ext}`).toEqual({ ok: false, error: mismatchError(ext) });
  }
  expect(mismatchError("flac")).toBe("This doesn't look like a FLAC file inside. Export it again as WAV, AIFF, FLAC, MP3, AAC or M4A.");
  // An MP3's empty ID3 tag and junk, renamed .flac (moved from E2E, #443).
  expect(await check("flac", Buffer.from("ID3\u0004\0\0\0\0\0\0junk"))).toEqual({ ok: false, error: mismatchError("flac") });
});

test("an AAC (ADTS) file is not an MP3 frame, and the other way round", async () => {
  const adts = fixture("tone-5s.aac");
  expect(await check("mp3", adts)).toEqual({ ok: false, error: mismatchError("mp3") });
  // An MPEG layer III frame header with no ID3 tag (MPEG-1, 128 kbit/s, 44.1 kHz).
  const frame = Buffer.from([0xff, 0xfb, 0x90, 0x64, 0, 0, 0, 0]);
  expect(await check("mp3", frame)).toEqual(OK);
  expect(await check("aac", frame)).toEqual({ ok: false, error: mismatchError("aac") });
  // MPEG version "reserved" (bits 01) isn't a frame.
  expect(await check("mp3", Buffer.from([0xff, 0xeb, 0x90, 0x64]))).toEqual({ ok: false, error: mismatchError("mp3") });
});

test("an ID3 tag before ADTS frames is skipped, footer included", async () => {
  const adts = fixture("tone-5s.aac");
  const tag = (size: number, footer: boolean) => {
    const h = Buffer.from([0x49, 0x44, 0x33, 4, 0, footer ? 0x10 : 0, 0, 0, (size >> 7) & 0x7f, size & 0x7f]);
    return Buffer.concat([h, Buffer.alloc(size + (footer ? 10 : 0))]);
  };
  expect(await check("aac", Buffer.concat([tag(300, false), adts]))).toEqual(OK);
  expect(await check("aac", Buffer.concat([tag(300, true), adts]))).toEqual(OK);
  // A tag followed by something that isn't ADTS (an MP3 renamed .aac).
  expect(await check("aac", fixture("tone-5s.mp3"))).toEqual({ ok: false, error: mismatchError("aac") });
});

test("empty, short and junk files are refused, never thrown on", async () => {
  for (const ext of ["wav", "flac", "mp3", "aac", "m4a", "aiff", "aif"] as UploadExt[]) {
    for (const buf of [Buffer.alloc(0), Buffer.from("x"), Buffer.alloc(5000, 1), Buffer.from("<html><body>hi</body></html>")]) {
      expect(await check(ext, buf), `${ext} ${buf.length}`).toEqual({ ok: false, error: mismatchError(ext) });
    }
  }
});

test("an Apple Lossless M4A is refused with its own message", async () => {
  expect(await check("m4a", fixture("tone-1s-alac.m4a"))).toEqual({ ok: false, error: ALAC_ERROR });
  expect(ALAC_ERROR).toBe("This M4A is Apple Lossless. Export it as WAV, FLAC or AIFF, or as AAC.");
});

test("M4A: the moov box can come after the audio (no fast start), and only its box headers are read", async () => {
  const mdat = box("mdat", Buffer.alloc(4 * 1024 * 1024));
  const reads: number[] = [];
  const file = Buffer.concat([ftyp, box("free"), mdat, box("moov", box("mvhd", Buffer.alloc(100)), trak("mp4a"))]);
  expect(await checkAudioContent("m4a", reader(file, reads))).toEqual(OK);
  expect(Math.max(...reads)).toBeLessThanOrEqual(16);
});

test("M4A: the sound track's codec decides, not a video or text track", async () => {
  const m4a = (...traks: Buffer[]) => Buffer.concat([ftyp, box("moov", ...traks)]);
  expect(await check("m4a", m4a(trak("avc1", "vide"), trak("mp4a")))).toEqual(OK);
  expect(await check("m4a", m4a(trak("mp4a", "vide")))).toEqual({ ok: false, error: M4A_NOT_AAC_ERROR });
  expect(await check("m4a", m4a(trak("alac")))).toEqual({ ok: false, error: ALAC_ERROR });
  // Any Apple Lossless sound track is refused, even beside an AAC one.
  expect(await check("m4a", m4a(trak("mp4a"), trak("alac")))).toEqual({ ok: false, error: ALAC_ERROR });
  // Other codecs in MP4 (Opus, AC-3, FLAC-in-MP4) aren't AAC.
  for (const codec of ["Opus", "ac-3", "fLaC"]) {
    expect(await check("m4a", m4a(trak(codec))), codec).toEqual({ ok: false, error: M4A_NOT_AAC_ERROR });
  }
  expect(await check("m4a", m4a())).toEqual({ ok: false, error: M4A_NOT_AAC_ERROR });
  expect(M4A_NOT_AAC_ERROR).toBe("This M4A has no AAC audio in it. Export it as AAC, or as WAV or FLAC.");
});

test("M4A: 64-bit and to-the-end box sizes are followed; a broken size stops the walk", async () => {
  const moov = box("moov", trak("mp4a"));
  // mdat with a 64-bit size (size field 1, then the real size).
  const big = Buffer.alloc(16 + 100);
  big.writeUInt32BE(1, 0); big.write("mdat", 4, "latin1"); big.writeBigUInt64BE(BigInt(big.length), 8);
  expect(await check("m4a", Buffer.concat([ftyp, big, moov]))).toEqual(OK);
  // moov as the last box with size 0 ("to the end of the file").
  const open = Buffer.from(moov); open.writeUInt32BE(0, 0);
  expect(await check("m4a", Buffer.concat([ftyp, open]))).toEqual(OK);
  // A box claiming more bytes than the file has (truncated download): no moov found.
  const cut = box("mdat", Buffer.alloc(10)); cut.writeUInt32BE(1_000_000, 0);
  expect(await check("m4a", Buffer.concat([ftyp, cut, moov]))).toEqual({ ok: false, error: mismatchError("m4a") });
  // A size smaller than its own header.
  const tiny = box("free"); tiny.writeUInt32BE(4, 0);
  expect(await check("m4a", Buffer.concat([ftyp, tiny, moov]))).toEqual({ ok: false, error: mismatchError("m4a") });
  // ftyp, but no moov at all.
  expect(await check("m4a", Buffer.concat([ftyp, box("mdat", Buffer.alloc(10))]))).toEqual({ ok: false, error: mismatchError("m4a") });
});

const id3 = (size: number) =>
  Buffer.concat([Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, (size >> 7) & 0x7f, size & 0x7f]), Buffer.alloc(size)]);

test("RF64 and BW64 WAVs pass; a FLAC with an ID3 tag in front is refused with its own message (#318)", async () => {
  for (const tag of ["RF64", "BW64"]) {
    const wav = Buffer.alloc(44);
    wav.write(tag, 0); wav.writeUInt32LE(0xffffffff, 4); wav.write("WAVE", 8);
    expect(await check("wav", wav), tag).toEqual(OK);
  }
  const notWave = Buffer.alloc(12); notWave.write("RF64", 0); notWave.write("AVI ", 8);
  expect(await check("wav", notWave)).toEqual({ ok: false, error: mismatchError("wav") });
  // Firefox can't decode a FLAC whose stream doesn't start at byte 0 (#318).
  expect(await check("flac", Buffer.concat([id3(200), fixture("tone-5s.flac")]))).toEqual({ ok: false, error: FLAC_ID3_ERROR });
  expect(await check("flac", Buffer.concat([id3(200), fixture("tone-5s.mp3")]))).toEqual({ ok: false, error: mismatchError("flac") });
});

test("headerChannels reads the channel count of FLAC, ADTS and M4A; null when unknown", async () => {
  const flac = fixture("tone-5s.flac");
  expect(await headerChannels("flac", reader(flac))).toBe(2);
  expect(await headerChannels("flac", reader(Buffer.concat([id3(50), flac])))).toBeNull(); // refused anyway (#318)
  const six = Buffer.from(flac); six[20] = (six[20] & 0xf1) | (5 << 1); // channels − 1 = 5
  expect(await headerChannels("flac", reader(six))).toBe(6);
  expect(await headerChannels("aac", reader(fixture("tone-5s.aac")))).toBe(2);
  const adts51 = Buffer.from(fixture("tone-5s.aac")); adts51[2] = (adts51[2] & 0xfe) | 1; adts51[3] = (adts51[3] & 0x3f) | (2 << 6); // config 6
  expect(await headerChannels("aac", reader(adts51))).toBe(6);
  const adts71 = Buffer.from(fixture("tone-5s.aac")); adts71[2] |= 1; adts71[3] |= 3 << 6; // config 7 = 8 channels
  expect(await headerChannels("aac", reader(adts71))).toBe(8);
  expect(await headerChannels("m4a", reader(fixture("tone-5s.m4a")))).toBe(2);
  expect(await headerChannels("m4a", reader(fixture("tone-1s-alac.m4a")))).toBe(2);
  // Hand-built sample entries: version 0 with 6 channels, and a QuickTime version 2 with 3 in the old field, 6 in the new.
  const entry = (body: Buffer) => {
    const hdlr = box("hdlr", Buffer.alloc(8), Buffer.from("soun", "latin1"), Buffer.alloc(12));
    const stsd = box("stsd", Buffer.from([0, 0, 0, 0, 0, 0, 0, 1]), box("mp4a", body));
    return Buffer.concat([ftyp, box("moov", box("trak", box("mdia", hdlr, box("minf", box("stbl", stsd)))))]);
  };
  const v0 = Buffer.alloc(28); v0.writeUInt16BE(6, 16);
  expect(await headerChannels("m4a", reader(entry(v0)))).toBe(6);
  const v2 = Buffer.alloc(64); v2.writeUInt16BE(2, 8); v2.writeUInt16BE(3, 16); v2.writeUInt32BE(6, 40);
  expect(await headerChannels("m4a", reader(entry(v2)))).toBe(6);
  // Junk, and formats that don't say (MP3 is at most stereo; WAV is streamed).
  expect(await headerChannels("flac", reader(Buffer.from("junk")))).toBeNull();
  expect(await headerChannels("aac", reader(Buffer.alloc(10)))).toBeNull();
  expect(await headerChannels("m4a", reader(Buffer.alloc(10)))).toBeNull();
  expect(await headerChannels("mp3", reader(fixture("tone-5s.mp3")))).toBeNull();
});

test("AIFF and AIFF-C with plain PCM pass, as .aiff or .aif (#305)", async () => {
  for (const name of ["tone-3s.aiff", "tone-1s-24bit.aif", "tone-1s-float-clipped.aif"]) {
    expect(await check("aiff", fixture(name)), name).toEqual(OK);
    expect(await check("aif", fixture(name)), name).toEqual(OK);
  }
});

test("compressed AIFF-C is refused with its compression type; other formats as .aiff don't look like AIFF", async () => {
  expect(await check("aif", fixture("tone-1s-ima4.aif"))).toEqual({ ok: false, error: compressedAiffError("ima4") });
  expect(await check("aiff", fixture("tone-1s-ima4.aif"))).toEqual({ ok: false, error: compressedAiffError("ima4") });
  expect(compressedAiffError("ima4")).toBe("Compressed AIFF-C (ima4) can't be uploaded. Export it as AIFF, WAV or FLAC.");
  expect(await check("aiff", fixture("tone-5s.flac"))).toEqual({ ok: false, error: mismatchError("aiff") });
  expect(mismatchError("mp3")).toMatch(/^This doesn't look like an MP3 file/);
  expect(mismatchError("wav")).toMatch(/^This doesn't look like a WAV file/);
  expect(mismatchError("aif")).toBe("This doesn't look like an AIFF file inside. Export it again as WAV, AIFF, FLAC, MP3, AAC or M4A.");
  const wav = Buffer.alloc(44);
  wav.write("RIFF", 0); wav.writeUInt32LE(36, 4); wav.write("WAVE", 8);
  expect(await check("aiff", wav)).toEqual({ ok: false, error: mismatchError("aiff") });
  expect(await check("wav", fixture("tone-3s.aiff"))).toEqual({ ok: false, error: mismatchError("wav") });
});

test("previewNote: a line for a float or 32-bit AIFF only", async () => {
  expect(await previewNote("aif", reader(fixture("tone-1s-float-clipped.aif")))).toBe(
    "32-bit float AIFF: listeners will hear a 24-bit preview made from it. Your file is stored as uploaded.",
  );
  expect(await previewNote("aiff", reader(fixture("tone-3s.aiff")))).toBeNull();
  expect(await previewNote("aif", reader(fixture("tone-1s-24bit.aif")))).toBeNull();
  expect(await previewNote("wav", reader(fixture("tone-3s.aiff")))).toBeNull();
  expect(await previewNote("aiff", reader(fixture("tone-1s-ima4.aif")))).toBeNull();
});

test("headerChannels reads an AIFF's COMM", async () => {
  expect(await headerChannels("aiff", reader(fixture("tone-3s.aiff")))).toBe(2);
  expect(await headerChannels("aif", reader(fixture("tone-1s-ima4.aif")))).toBeNull();
});
