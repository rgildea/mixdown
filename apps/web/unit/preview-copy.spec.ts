// The preview copy's pure parts (#455, ADR 0025): the copy's rate and channels, the size cap, the encoder-delay
// measurement and the MP4 writer (read back box by box). The encode itself runs in a browser (WebCodecs, LAME): the
// alignment E2E covers it.
import { expect, test } from "@playwright/test";
import {
  AAC_FRAME,
  delayProbe,
  findBox,
  measureDelay,
  muxAacMp4,
  previewChannels,
  previewFits,
  previewSampleRate,
  readBoxes,
} from "../src/lib/preview-copy";

test("the copy's rate: 44.1 kHz for 44.1 and its multiples (and unknown), else 48 kHz", () => {
  expect(previewSampleRate(44100)).toBe(44100);
  expect(previewSampleRate(88200)).toBe(44100);
  expect(previewSampleRate(176400)).toBe(44100);
  expect(previewSampleRate(48000)).toBe(48000);
  expect(previewSampleRate(96000)).toBe(48000);
  expect(previewSampleRate(32000)).toBe(48000);
  expect(previewSampleRate(null)).toBe(44100);
  expect(previewSampleRate(undefined)).toBe(44100);
  expect(previewSampleRate(Number.NaN)).toBe(44100);
});

test("mono stays mono; anything wider becomes stereo", () => {
  expect(previewChannels(1)).toBe(1);
  expect(previewChannels(2)).toBe(2);
  expect(previewChannels(6)).toBe(2);
  expect(previewChannels(0)).toBe(1);
});

test("a mix fits while its decoded samples and the copy's stay under 700 MB", () => {
  expect(previewFits(null, 2, 48000)).toBe(true); // unknown length: try
  expect(previewFits(0, 2, 48000)).toBe(true);
  expect(previewFits(10 * 60_000, 2, 48000)).toBe(true); // 10 min stereo: ~440 MB
  expect(previewFits(16 * 60_000, 2, 48000)).toBe(false); // 16 min: ~700+ MB
  expect(previewFits(5 * 60_000, 6, 48000)).toBe(true); // 5.1: decoded 6 channels + stereo copy, ~440 MB
  expect(previewFits(10 * 60_000, 6, 48000)).toBe(false);
  expect(previewFits(10 * 60_000, null, 48000)).toBe(true); // channels unknown: stereo
});

test("measureDelay finds the lag of a delayed copy of the probe, and 0 for none", () => {
  const probe = delayProbe(48000);
  for (const lag of [0, 1, 1024, 1105, 2112, 4000]) {
    const delayed = new Float32Array(probe.length + lag);
    // A lossy-ish copy: delayed, scaled, a little noise.
    for (let i = 0; i < probe.length; i++) delayed[i + lag] = probe[i] * 0.9 + Math.sin(i) * 0.001;
    expect(measureDelay(probe, delayed)).toBe(lag);
  }
});

test("the probe is silence, a burst, silence", () => {
  const p = delayProbe(44100);
  expect(p.length).toBe(22050);
  expect(p[0]).toBe(0);
  expect(p[p.length - 1]).toBe(0);
  expect(Math.max(...p.subarray(4410, 13230).map(Math.abs))).toBeGreaterThan(0.3);
  expect(delayProbe(44100)).toEqual(p); // seeded: the same every time
});

/** A fake track: `count` frames whose bytes say their index. */
const frames = (count: number) => Array.from({ length: count }, (_, i) => new Uint8Array([i & 0xff, 0x21, 0x10, i >> 8]));

function file(count = 50, priming = 2112, samples = 48_000) {
  const parts = muxAacMp4({ sampleRate: 48000, channels: 2, config: new Uint8Array([0x11, 0x90]), frames: frames(count), priming, samples });
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return all;
}
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

test("an .m4a is ftyp, moov, mdat, in that order (moov first: it starts playing before it's all fetched)", () => {
  const b = file();
  expect(readBoxes(b).map((x) => x.type)).toEqual(["ftyp", "moov", "mdat"]);
  const ftyp = findBox(b, ["ftyp"])!;
  expect(String.fromCharCode(...b.subarray(ftyp.body, ftyp.body + 4))).toBe("M4A ");
  // Every box's size adds up to the file.
  expect(readBoxes(b).reduce((n, x) => n + x.size, 0)).toBe(b.length);
});

test("the chunk offset points at the first frame, and the sizes table lists every frame", () => {
  const b = file(50);
  const stco = findBox(b, ["moov", "trak", "mdia", "minf", "stbl", "stco"])!;
  const offset = view(b).getUint32(stco.body + 8);
  expect(Array.from(b.subarray(offset, offset + 4))).toEqual([0, 0x21, 0x10, 0]);
  expect(Array.from(b.subarray(offset + 4 * 49, offset + 4 * 50))).toEqual([49, 0x21, 0x10, 0]);
  const stsz = findBox(b, ["moov", "trak", "mdia", "minf", "stbl", "stsz"])!;
  expect(view(b).getUint32(stsz.body + 8)).toBe(50);
  expect(view(b).getUint32(stsz.body + 12)).toBe(4);
  const stts = findBox(b, ["moov", "trak", "mdia", "minf", "stbl", "stts"])!;
  expect([view(b).getUint32(stts.body + 8), view(b).getUint32(stts.body + 12)]).toEqual([50, AAC_FRAME]);
});

test("the edit list skips the priming and plays the source's length", () => {
  const b = file(50, 2112, 48_000);
  const elst = findBox(b, ["moov", "trak", "edts", "elst"])!;
  const v = view(b);
  expect(v.getUint32(elst.body + 4)).toBe(1); // one entry
  expect(v.getUint32(elst.body + 8)).toBe(48_000); // segment duration
  expect(v.getUint32(elst.body + 12)).toBe(2112); // media time: after the priming
  expect(v.getUint16(elst.body + 16)).toBe(1); // rate 1.0
  const mdhd = findBox(b, ["moov", "trak", "mdia", "mdhd"])!;
  expect(v.getUint32(mdhd.body + 12)).toBe(48000);
  expect(v.getUint32(mdhd.body + 16)).toBe(50 * AAC_FRAME); // the media: every frame
  const mvhd = findBox(b, ["moov", "mvhd"])!;
  expect(v.getUint32(mvhd.body + 16)).toBe(48_000); // the movie: what plays
});

test("a source longer than the frames after the priming is cut to what's there", () => {
  const b = file(10, 1024, 48_000);
  const elst = findBox(b, ["moov", "trak", "edts", "elst"])!;
  expect(view(b).getUint32(elst.body + 8)).toBe(10 * AAC_FRAME - 1024);
});

test("the sample entry says AAC-LC with the encoder's AudioSpecificConfig, rate and channels", () => {
  const b = file();
  const mp4a = findBox(b, ["moov", "trak", "mdia", "minf", "stbl", "stsd"])!;
  // stsd: version/flags, entry count, then the mp4a entry.
  const entry = readBoxes(b, mp4a.body + 8, mp4a.start + mp4a.size)[0];
  expect(entry.type).toBe("mp4a");
  const v = view(b);
  expect(v.getUint16(entry.body + 16)).toBe(2); // channels
  expect(v.getUint32(entry.body + 24)).toBe(48000 * 65536);
  const esds = readBoxes(b, entry.body + 28, entry.start + entry.size)[0];
  expect(esds.type).toBe("esds");
  const body = Array.from(b.subarray(esds.body + 4, esds.start + esds.size));
  expect(body[0]).toBe(0x03); // ES_Descriptor
  const dc = body.indexOf(0x04);
  expect(body[dc + 5]).toBe(0x40); // MPEG-4 audio
  const dsi = body.indexOf(0x05, dc + 5 + 13);
  expect(body.slice(dsi + 5, dsi + 7)).toEqual([0x11, 0x90]);
});
