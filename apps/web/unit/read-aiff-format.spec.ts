// readAiffFormat walks an AIFF's chunks to find COMM and SSND (#305). The waveform scan, the content check and the FLAC
// copy all trust what it returns, so a header it can't read must come back not ok rather than a wrong format.
import { expect, test } from "@playwright/test";
import { isPreview, readAiffFormat, readExtended } from "../src/lib/pcm-format";
import { blob, chunk, commBody, extended, form, ssndBody } from "./aiff-builder";

const samples = (n: number) => Buffer.alloc(n, 1);
const read = (b: Buffer) => readAiffFormat(blob(b));

test("a plain AIFF: big-endian integer, COMM then SSND", async () => {
  expect(await read(form("AIFF", chunk("COMM", commBody()), chunk("SSND", ssndBody(samples(16)))))).toEqual({
    ok: true,
    format: {
      kind: "int",
      bytes: 2,
      bits: 16,
      channels: 2,
      sampleRate: 48000,
      dataStart: 12 + 26 + 8 + 8,
      dataBytes: 16,
      littleEndian: false,
      unsigned8: false,
      compression: "NONE",
    },
  });
});

test("AIFF-C: NONE, twos, sowt, fl32 and fl64 are plain PCM", async () => {
  const cases = [
    ["NONE", 24, { kind: "int", bytes: 3, littleEndian: false }],
    ["twos", 16, { kind: "int", bytes: 2, littleEndian: false }],
    ["sowt", 16, { kind: "int", bytes: 2, littleEndian: true }],
    ["sowt", 24, { kind: "int", bytes: 3, littleEndian: true }],
    ["fl32", 32, { kind: "float", bytes: 4, bits: 32 }],
    ["FL32", 32, { kind: "float", bytes: 4 }],
    ["fl64", 64, { kind: "float", bytes: 8, bits: 64 }],
    ["FL64", 64, { kind: "float", bytes: 8 }],
  ] as const;
  for (const [compression, bits, want] of cases) {
    const frames = 2;
    const file = form("AIFC", chunk("FVER", Buffer.alloc(4)), chunk("COMM", commBody({ bits, frames, compression })), chunk("SSND", ssndBody(samples((frames * 2 * bits) / 8))));
    const r = await read(file);
    expect(r, compression).toMatchObject({ ok: true, format: { ...want, compression } });
  }
});

test("compressed AIFF-C is refused with its type", async () => {
  for (const compression of ["ima4", "ulaw", "alaw", "ALAW", "GSM ", "MAC3"]) {
    const file = form("AIFC", chunk("COMM", commBody({ compression })), chunk("SSND", ssndBody(samples(16))));
    expect(await read(file), compression).toEqual({ ok: false, compression });
  }
});

test("20-bit samples sit in 3 bytes; 8-bit AIFF is signed", async () => {
  const twenty = await read(form("AIFF", chunk("COMM", commBody({ bits: 20 })), chunk("SSND", ssndBody(samples(24)))));
  expect(twenty).toMatchObject({ ok: true, format: { bits: 20, bytes: 3, dataBytes: 24 } });
  const eight = await read(form("AIFF", chunk("COMM", commBody({ bits: 8 })), chunk("SSND", ssndBody(samples(8)))));
  expect(eight).toMatchObject({ ok: true, format: { bits: 8, bytes: 1, unsigned8: false } });
});

test("chunks of odd size are padded, and chunks before COMM are skipped", async () => {
  const file = form("AIFF", chunk("NAME", Buffer.from("odd")), chunk("ANNO", Buffer.alloc(101)), chunk("COMM", commBody()), chunk("SSND", ssndBody(samples(16))));
  expect(await read(file)).toMatchObject({ ok: true, format: { dataStart: 12 + 12 + 110 + 26 + 16, dataBytes: 16 } });
});

test("SSND before COMM, and SSND's offset field skips padding before the samples", async () => {
  const file = form("AIFF", chunk("SSND", ssndBody(samples(16), 6)), chunk("COMM", commBody()));
  expect(await read(file)).toMatchObject({ ok: true, format: { dataStart: 12 + 16 + 6, dataBytes: 16 } });
});

test("the samples are whole frames, no more than COMM's frame count and no more than the file holds", async () => {
  // COMM says 4 frames (16 bytes); SSND holds 21 bytes.
  const extra = form("AIFF", chunk("COMM", commBody()), chunk("SSND", ssndBody(samples(21))));
  expect(await read(extra)).toMatchObject({ ok: true, format: { dataBytes: 16 } });
  // COMM says 100 frames; the file was cut after 10 bytes of samples.
  const cut = form("AIFF", chunk("COMM", commBody({ frames: 100 })), chunk("SSND", ssndBody(samples(10)), 8 + 400));
  expect(await read(cut)).toMatchObject({ ok: true, format: { dataBytes: 8 } });
  // A writer that left SSND's size at 0.
  const zero = form("AIFF", chunk("COMM", commBody()), chunk("SSND", ssndBody(samples(16)), 0));
  expect(await read(zero)).toMatchObject({ ok: true, format: { dataBytes: 16 } });
});

test("what it can't read is not ok", async () => {
  const comm = chunk("COMM", commBody());
  const ssnd = chunk("SSND", ssndBody(samples(16)));
  const cases: [string, Buffer][] = [
    ["empty", Buffer.alloc(0)],
    ["a WAV", Buffer.from("RIFF\0\0\0\0WAVE", "latin1")],
    ["FORM of another type", form("8SVX", comm, ssnd)],
    ["no COMM", form("AIFF", ssnd)],
    ["no SSND", form("AIFF", comm)],
    ["COMM cut short", form("AIFF", chunk("COMM", Buffer.alloc(10)), ssnd)],
    ["zero channels", form("AIFF", chunk("COMM", commBody({ channels: 0 })), ssnd)],
    ["9 channels (FLAC holds 8)", form("AIFF", chunk("COMM", commBody({ channels: 9 })), ssnd)],
    ["a fractional sample rate", form("AIFF", chunk("COMM", commBody({ rate: 44100.5 })), ssnd)],
    ["a sample rate of 0", form("AIFF", chunk("COMM", commBody({ rate: 0 })), ssnd)],
    ["40-bit integer", form("AIFF", chunk("COMM", commBody({ bits: 40 })), ssnd)],
    ["0-bit", form("AIFF", chunk("COMM", commBody({ bits: 0 })), ssnd)],
    ["AIFF-C without a compression type", form("AIFC", chunk("COMM", commBody()), ssnd)],
  ];
  for (const [name, file] of cases) expect((await read(file)).ok, name).toBe(false);
});

test("readExtended reads AIFF's 80-bit sample rates", () => {
  for (const rate of [8000, 22050, 44100, 48000, 88200, 96000, 176400, 192000, 384000, 44100.5]) {
    expect(readExtended(new DataView(extended(rate).buffer), 0), String(rate)).toBe(rate);
  }
  expect(readExtended(new DataView(new ArrayBuffer(10)), 0)).toBe(0);
  // 44.1 kHz as written by Logic and Pro Tools: 400E AC44 0000 0000 0000.
  expect(readExtended(new DataView(Uint8Array.from([0x40, 0x0e, 0xac, 0x44, 0, 0, 0, 0, 0, 0]).buffer), 0)).toBe(44100);
});

test("isPreview: float, or integer above 24 bits", () => {
  expect(isPreview({ kind: "float", bits: 32 })).toBe(true);
  expect(isPreview({ kind: "float", bits: 64 })).toBe(true);
  expect(isPreview({ kind: "int", bits: 32 })).toBe(true);
  expect(isPreview({ kind: "int", bits: 24 })).toBe(false);
  expect(isPreview({ kind: "int", bits: 20 })).toBe(false);
  expect(isPreview({ kind: "int", bits: 16 })).toBe(false);
});
