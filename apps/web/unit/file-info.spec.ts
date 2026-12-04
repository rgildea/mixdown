// The header reader for file info (#505, ADR 0010 "File info"): real fixtures for every format, hand-built headers for
// the edges (float WAV, 5.1 FLAC, tags around an MP3, HE-AAC, RF64).
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { ByteReader } from "../src/lib/audio-content";
import { audioSpecificConfig, mpegFrame, readHeaderInfo } from "../src/lib/file-info";
import { averageKbps } from "../src/lib/file-info-rules";
import { flacBlock, id3, riffChunk, rf64, wav } from "./tag-builders";

const fixture = (name: string) => readFileSync(path.join(__dirname, "..", "e2e", "fixtures", name));
const reader = (buf: Buffer): ByteReader => ({
  size: buf.length,
  read: async (start, length) => new Uint8Array(buf.subarray(Math.max(0, start), Math.max(0, start + length))),
});

/** A fmt chunk: format code (1 int, 3 float, 0xFFFE extensible), channels, rate, bits. */
function fmt(code: number, channels: number, rate: number, bits: number): Buffer {
  const ext = code === 0xfffe;
  const b = Buffer.alloc(ext ? 40 : 16);
  b.writeUInt16LE(code, 0);
  b.writeUInt16LE(channels, 2);
  b.writeUInt32LE(rate, 4);
  b.writeUInt32LE((rate * channels * bits) / 8, 8);
  b.writeUInt16LE((channels * bits) / 8, 12);
  b.writeUInt16LE(bits, 14);
  if (ext) {
    b.writeUInt16LE(22, 16);
    b.writeUInt16LE(3, 24); // SubFormat GUID starts with the real code: float
  }
  return riffChunk("fmt ", b);
}

test("every fixture format: rate, channels, and depth or audio bytes", async () => {
  expect(await readHeaderInfo("flac", reader(fixture("tone-5s.flac")))).toEqual({ sampleRate: 48000, channels: 2, sampleFormat: "int", bits: 24 });
  expect(await readHeaderInfo("aiff", reader(fixture("tone-3s.aiff")))).toEqual({ sampleRate: 48000, channels: 2, sampleFormat: "int", bits: 16 });
  expect(await readHeaderInfo("aif", reader(fixture("tone-1s-24bit.aif")))).toEqual({ sampleRate: 44100, channels: 2, sampleFormat: "int", bits: 24 });
  expect(await readHeaderInfo("aif", reader(fixture("tone-1s-float-clipped.aif")))).toEqual({ sampleRate: 48000, channels: 2, sampleFormat: "float", bits: 32 });

  const mp3 = fixture("tone-5s.mp3");
  const m = await readHeaderInfo("mp3", reader(mp3));
  expect(m).toMatchObject({ sampleRate: 44100, channels: 2 });
  expect(averageKbps(m.audioBytes, 5000)).toBeGreaterThanOrEqual(31); // ffprobe: 32 kbps
  expect(averageKbps(m.audioBytes, 5000)).toBeLessThanOrEqual(34);
  const low = await readHeaderInfo("mp3", reader(fixture("tone-15min-8kbps.mp3")));
  expect(low).toMatchObject({ sampleRate: 8000, channels: 1 });

  const aac = await readHeaderInfo("aac", reader(fixture("tone-5s.aac")));
  expect(aac).toMatchObject({ sampleRate: 48000, channels: 2 });
  expect(aac.audioBytes).toBe(fixture("tone-5s.aac").length);

  const m4a = await readHeaderInfo("m4a", reader(fixture("tone-5s.m4a")));
  expect(m4a).toMatchObject({ sampleRate: 48000, channels: 2 });
  expect(m4a.audioBytes).toBeGreaterThan(0);
  expect(m4a.audioBytes).toBeLessThan(fixture("tone-5s.m4a").length); // the moov box isn't audio
  expect(averageKbps(m4a.audioBytes, 5000)).toBeGreaterThan(110); // ffprobe: ~127 kbps
  expect(averageKbps(m4a.audioBytes, 5000)).toBeLessThan(140);
});

test("WAV: integer, float, extensible; RF64 and compressed WAVs give nothing", async () => {
  const data = riffChunk("data", Buffer.alloc(24));
  expect(await readHeaderInfo("wav", reader(wav(fmt(1, 2, 48000, 24), data)))).toEqual({ sampleRate: 48000, channels: 2, sampleFormat: "int", bits: 24 });
  expect(await readHeaderInfo("wav", reader(wav(fmt(3, 2, 96000, 32), data)))).toEqual({ sampleRate: 96000, channels: 2, sampleFormat: "float", bits: 32 });
  expect(await readHeaderInfo("wav", reader(wav(fmt(0xfffe, 6, 48000, 32), riffChunk("data", Buffer.alloc(48)))))).toEqual({
    sampleRate: 48000,
    channels: 6,
    sampleFormat: "float",
    bits: 32,
  });
  expect(await readHeaderInfo("wav", reader(rf64("RF64", 8)))).toEqual({});
  expect(await readHeaderInfo("wav", reader(wav(fmt(2, 2, 44100, 4), data)))).toEqual({}); // ADPCM
  expect(await readHeaderInfo("wav", reader(Buffer.from("not a wav")))).toEqual({});
});

test("FLAC: STREAMINFO's rate, channels and bits", async () => {
  // 44.1 kHz, 6 channels, 16 bits: rate 20 bits, channels − 1 in 3, bits − 1 in 5.
  const si = Buffer.alloc(34);
  const rate = 44100;
  si[10] = rate >> 12;
  si[11] = (rate >> 4) & 0xff;
  si[12] = ((rate & 0xf) << 4) | ((6 - 1) << 1) | ((16 - 1) >> 4);
  si[13] = ((16 - 1) & 0xf) << 4;
  const flac = Buffer.concat([Buffer.from("fLaC"), flacBlock(0, si, true)]);
  expect(await readHeaderInfo("flac", reader(flac))).toEqual({ sampleRate: 44100, channels: 6, sampleFormat: "int", bits: 16 });
  // An ID3 tag in front is refused on pick (#318); the reader gives nothing rather than guess.
  expect(await readHeaderInfo("flac", reader(Buffer.concat([id3(4, Buffer.alloc(0)), flac])))).toEqual({});
});

/** A layer III frame: MPEG-1, 128 kbps, 44.1 kHz, joint stereo (or mono), 417 bytes. */
function l3Frame(mono = false): Buffer {
  const b = Buffer.alloc(417);
  b.set([0xff, 0xfb, 0x90, mono ? 0xc4 : 0x44]);
  return b;
}

test("MP3: the first real frame after the ID3 tag and any padding; tags at the end aren't audio", async () => {
  const frames = Buffer.concat([l3Frame(), l3Frame(), l3Frame()]);
  // A stray 0xFF in the padding isn't a frame: the next frame must follow.
  const padding = Buffer.from([0, 0, 0xff, 0xfb, 0x90, 0x44, 0, 0]);
  const id3v1 = Buffer.concat([Buffer.from("TAG"), Buffer.alloc(125)]);
  const apeFooter = Buffer.alloc(32);
  apeFooter.write("APETAGEX", 0);
  apeFooter.writeUInt32LE(2000, 8);
  apeFooter.writeUInt32LE(32 + 40, 12); // items (40) + footer
  apeFooter.writeUInt32LE(0x80000000, 20); // has a header
  const ape = Buffer.concat([Buffer.alloc(32), Buffer.alloc(40), apeFooter]);
  const file = Buffer.concat([id3(3, Buffer.alloc(30)), padding, frames, ape, id3v1]);
  expect(await readHeaderInfo("mp3", reader(file))).toEqual({ sampleRate: 44100, channels: 2, audioBytes: frames.length });
  const mono = Buffer.concat([l3Frame(true), l3Frame(true)]);
  expect(await readHeaderInfo("mp3", reader(mono))).toEqual({ sampleRate: 44100, channels: 1, audioBytes: mono.length });
  expect(await readHeaderInfo("mp3", reader(Buffer.alloc(100)))).toEqual({});
});

test("mpegFrame: MPEG-2 and 2.5 rates; reserved fields aren't frames", () => {
  expect(mpegFrame(new Uint8Array([0xff, 0xf3, 0x90, 0x44]), 0)).toMatchObject({ sampleRate: 22050 }); // MPEG-2
  expect(mpegFrame(new Uint8Array([0xff, 0xe3, 0x90, 0x44]), 0)).toMatchObject({ sampleRate: 11025 }); // MPEG-2.5
  expect(mpegFrame(new Uint8Array([0xff, 0xeb, 0x90, 0x44]), 0)).toBeNull(); // version reserved
  expect(mpegFrame(new Uint8Array([0xff, 0xfb, 0x9c, 0x44]), 0)).toBeNull(); // rate index reserved
  expect(mpegFrame(new Uint8Array([0xff, 0xfb, 0xf0, 0x44]), 0)).toBeNull(); // bit rate index "bad"
});

/** An esds box body around an AudioSpecificConfig. */
function esds(asc: number[]): Buffer {
  const dsi = [0x05, asc.length, ...asc];
  const dcd = [0x04, 13 + dsi.length, 0x40, 0x15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...dsi];
  const es = [0x03, 3 + dcd.length, 0, 1, 0, ...dcd];
  return Buffer.from([0, 0, 0, 0, ...es]);
}
const asc = (b: Buffer) => audioSpecificConfig(reader(b), 0, b.length);

test("AudioSpecificConfig: AAC-LC, HE-AAC's output rate, 5.1, and unreadable descriptors", async () => {
  // AAC-LC (2), 48 kHz (index 3), stereo: 00010 0011 0010 000
  expect(await asc(esds([0x11, 0x90]))).toEqual({ sampleRate: 48000, channels: 2 });
  // HE-AAC (5), core 22.05 kHz (index 7), stereo, extension 44.1 kHz (index 4): 00101 0111 0010 0100 + AOT 2
  expect(await asc(esds([0x2b, 0x92, 0x08, 0x00]))).toEqual({ sampleRate: 44100, channels: 2 });
  // AAC-LC 48 kHz, 5.1 (config 6)
  expect(await asc(esds([0x11, 0xb0]))).toEqual({ sampleRate: 48000, channels: 6 });
  expect(await asc(Buffer.from([0, 0, 0, 0, 0x99, 0, 0]))).toBe("unreadable");
});

test("HE-AAC can't be ruled out at a core rate of 24 kHz or below without explicit SBR: no rate, never half the real one", async () => {
  // Implicit SBR: AAC-LC (2) at 22.05 kHz (index 7), stereo: 00010 0111 0010 000
  expect(await asc(esds([0x13, 0x90]))).toEqual({ sampleRate: undefined, channels: 2 });
  // LC at 24 kHz (index 6) is ambiguous too; 32 kHz (index 5) isn't.
  expect(await asc(esds([0x13, 0x10]))).toEqual({ sampleRate: undefined, channels: 2 });
  expect(await asc(esds([0x12, 0x90]))).toEqual({ sampleRate: 32000, channels: 2 });
  // ADTS can't signal SBR at all: 22.05 kHz gives no rate, 44.1 kHz does.
  const adts = (index: number) => Buffer.from([0xff, 0xf1, 0x50 | (index << 2), 0x80, 0, 0x1f, 0xfc]);
  expect(await readHeaderInfo("aac", reader(adts(7)))).toEqual({ sampleRate: undefined, channels: 2, audioBytes: 7 });
  expect(await readHeaderInfo("aac", reader(adts(4)))).toEqual({ sampleRate: 44100, channels: 2, audioBytes: 7 });
  expect(await readHeaderInfo("aac", reader(adts(13)))).toMatchObject({ sampleRate: undefined }); // reserved index
});

test("extensible WAV: the valid bits (24 in 32-bit slots), not the container", async () => {
  const f = fmt(0xfffe, 2, 48000, 32);
  f.writeUInt16LE(1, 8 + 24); // SubFormat: PCM integer
  f.writeUInt16LE(24, 8 + 18); // wValidBitsPerSample
  expect(await readHeaderInfo("wav", reader(wav(f, riffChunk("data", Buffer.alloc(16)))))).toEqual({
    sampleRate: 48000, channels: 2, sampleFormat: "int", bits: 24,
  });
  f.writeUInt16LE(0, 8 + 18); // 0: not stated, so the container
  expect(await readHeaderInfo("wav", reader(wav(f, riffChunk("data", Buffer.alloc(16)))))).toMatchObject({ bits: 32 });
});

test("FLAC whose first block isn't STREAMINFO gives nothing", async () => {
  const flac = Buffer.concat([Buffer.from("fLaC"), flacBlock(4, Buffer.alloc(34), true)]);
  expect(await readHeaderInfo("flac", reader(flac))).toEqual({});
});

test("MP3 layer II: a stray header in the padding isn't taken for the first frame", async () => {
  // MPEG-1 layer II, 192 kbps, 48 kHz, stereo: 576 bytes per frame.
  const l2 = () => {
    const b = Buffer.alloc(576);
    b.set([0xff, 0xfd, 0xa4, 0x04]);
    return b;
  };
  expect(mpegFrame(l2(), 0)).toEqual({ sampleRate: 48000, channels: 2, length: 576 });
  const frames = Buffer.concat([l2(), l2()]);
  const stray = Buffer.from([0, 0xff, 0xfd, 0xa4, 0x04, 0, 0, 0]);
  expect(await readHeaderInfo("mp3", reader(Buffer.concat([stray, frames])))).toEqual({
    sampleRate: 48000, channels: 2, audioBytes: frames.length,
  });
  // Layer I, MPEG-1, 384 kbps at 44.1 kHz: (12 × 384000 / 44100) × 4 = 416 bytes.
  expect(mpegFrame(new Uint8Array([0xff, 0xff, 0xc0, 0x00]), 0)).toMatchObject({ sampleRate: 44100, length: 416 });
});

test("an APEv2 tag without a header is left out of the audio bytes", async () => {
  const frames = Buffer.concat([l3Frame(), l3Frame()]);
  const footer = Buffer.alloc(32);
  footer.write("APETAGEX", 0);
  footer.writeUInt32LE(2000, 8);
  footer.writeUInt32LE(32 + 20, 12); // items + footer, no header flag
  const file = Buffer.concat([frames, Buffer.alloc(20), footer]);
  expect(await readHeaderInfo("mp3", reader(file))).toMatchObject({ audioBytes: frames.length });
});

/** An MP4 box: 4-byte size, 4-byte type, body. */
function box(type: string, ...body: Buffer[]): Buffer {
  const b = Buffer.concat(body);
  const h = Buffer.alloc(8);
  h.writeUInt32BE(8 + b.length, 0);
  h.write(type, 4, "latin1");
  return Buffer.concat([h, b]);
}
/** An M4A with one mp4a sample entry (`version` 0, 1 or 2), these header fields, optional children, and an mdat. */
function m4a(version: 0 | 1 | 2, { rate = 44100, channels = 2, children = [] as Buffer[], mdat = 1000 } = {}): Buffer {
  const fields = Buffer.alloc(28 + (version === 1 ? 16 : version === 2 ? 36 : 0));
  fields.writeUInt16BE(version, 8);
  fields.writeUInt16BE(version === 2 ? 3 : channels, 16);
  fields.writeUInt16BE(version === 2 ? 1 : rate, 24);
  const entry = box("mp4a", fields, ...children);
  const hdlr = box("hdlr", Buffer.alloc(8), Buffer.from("soun", "latin1"), Buffer.alloc(12));
  const stsd = box("stsd", Buffer.from([0, 0, 0, 0, 0, 0, 0, 1]), entry);
  const moov = box("moov", box("trak", box("mdia", hdlr, box("minf", box("stbl", stsd)))));
  return Buffer.concat([box("ftyp", Buffer.from("M4A \0\0\0\0", "latin1")), moov, box("mdat", Buffer.alloc(mdat))]);
}

test("M4A sample entries: v0 and v1 headers, v2 through its esds, and a low rate with no esds", async () => {
  const lc48 = box("esds", esds([0x11, 0x90]));
  expect(await readHeaderInfo("m4a", reader(m4a(0, { rate: 44100, children: [box("esds", esds([0x12, 0x10]))] })))).toEqual({
    sampleRate: 44100, channels: 2, audioBytes: 1000,
  });
  expect(await readHeaderInfo("m4a", reader(m4a(1, { rate: 48000, children: [lc48] })))).toEqual({ sampleRate: 48000, channels: 2, audioBytes: 1000 });
  // v2: the header holds placeholders (3 channels, rate 1); only the esds is believed.
  expect(await readHeaderInfo("m4a", reader(m4a(2, { children: [lc48] })))).toEqual({ sampleRate: 48000, channels: 2, audioBytes: 1000 });
  expect(await readHeaderInfo("m4a", reader(m4a(2)))).toEqual({ sampleRate: undefined, channels: undefined, audioBytes: 1000 });
  // No esds: a 48 kHz header rate stands; a 22.05 kHz one might be HE-AAC's core, so none.
  expect(await readHeaderInfo("m4a", reader(m4a(0, { rate: 48000 })))).toMatchObject({ sampleRate: 48000 });
  expect(await readHeaderInfo("m4a", reader(m4a(0, { rate: 22050 })))).toMatchObject({ sampleRate: undefined });
  // An esds that doesn't parse: same rule.
  const junk = box("esds", Buffer.from([0, 0, 0, 0, 0x99, 0, 0]));
  expect(await readHeaderInfo("m4a", reader(m4a(0, { rate: 22050, children: [junk] })))).toMatchObject({ sampleRate: undefined });
  expect(await readHeaderInfo("m4a", reader(m4a(0, { rate: 44100, children: [junk] })))).toMatchObject({ sampleRate: 44100 });
});

test("HE-AAC v2 codes a mono core and plays in stereo: never shown as Mono when it might be", async () => {
  // Type 29 (PS), core 24 kHz (6), mono (1), extension 48 kHz (3) + AOT 2: 11101 0110 0001 0011 00010
  expect(await asc(esds([0xeb, 0x09, 0x88]))).toEqual({ sampleRate: 48000, channels: 2 });
  // Type 2, mono, core 22.05 kHz: may be implicit HE-AAC v2, so neither is known.
  expect(await asc(esds([0x13, 0x88]))).toEqual({ sampleRate: undefined, channels: undefined });
  // Type 2, mono, 48 kHz: plain mono AAC-LC.
  expect(await asc(esds([0x11, 0x88]))).toEqual({ sampleRate: 48000, channels: 1 });
  // M4A: a decided ASC wins (48 kHz mono stays Mono, whatever the sample entry's default 2 says).
  const m4aMono = (core: number[], channels: number) => reader(m4a(0, { rate: 48000, channels, children: [box("esds", esds(core))] }));
  expect(await readHeaderInfo("m4a", m4aMono([0x11, 0x88], 2))).toMatchObject({ channels: 1 });
  // An ambiguous mono core: the sample entry's 2 is believed, its 1 isn't (it may be the same core).
  expect(await readHeaderInfo("m4a", m4aMono([0x13, 0x88], 2))).toMatchObject({ channels: 2 });
  expect(await readHeaderInfo("m4a", m4aMono([0x13, 0x88], 1))).toMatchObject({ channels: undefined });
  // ADTS mono: at 22.05 kHz it may be HE-AAC v2; at 44.1 kHz it's mono.
  const adtsMono = (index: number) => Buffer.from([0xff, 0xf1, 0x50 | (index << 2), 0x40, 0, 0x1f, 0xfc]);
  expect(await readHeaderInfo("aac", reader(adtsMono(7)))).toMatchObject({ sampleRate: undefined, channels: undefined });
  expect(await readHeaderInfo("aac", reader(adtsMono(4)))).toMatchObject({ sampleRate: 44100, channels: 1 });
});
