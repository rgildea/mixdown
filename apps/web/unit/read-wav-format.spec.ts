// readWavFormat walks a WAV's RIFF chunks to find fmt and data (#125). scanWav trusts what it returns, so every
// header it can't read must come back null rather than a wrong format.
import { expect, test } from "@playwright/test";
import { readWavFormat } from "../src/lib/pcm-format";

/** One RIFF chunk: id, little-endian size (or `size` to lie about it), body, and a pad byte if the body is odd. */
function chunk(id: string, body: Uint8Array | Buffer, size = body.length): Buffer {
  const head = Buffer.alloc(8);
  head.write(id, 0, "latin1");
  head.writeUInt32LE(size >>> 0, 4);
  return Buffer.concat([head, Buffer.from(body), Buffer.alloc(body.length % 2)]);
}

type Fmt = { code?: number; channels?: number; rate?: number; bits?: number; blockAlign?: number };

/** A 16-byte PCM fmt body (2 ch, 48 kHz, 24-bit by default). */
function fmtBody({ code = 1, channels = 2, rate = 48000, bits = 24, blockAlign }: Fmt = {}): Buffer {
  const b = Buffer.alloc(16);
  const align = blockAlign ?? (channels * bits) / 8;
  b.writeUInt16LE(code, 0);
  b.writeUInt16LE(channels, 2);
  b.writeUInt32LE(rate, 4);
  b.writeUInt32LE(rate * align, 8);
  b.writeUInt16LE(align, 12);
  b.writeUInt16LE(bits, 14);
  return b;
}

/** A 40-byte WAVE_FORMAT_EXTENSIBLE fmt body whose SubFormat GUID starts with `sub` (1 = PCM, 3 = float). */
function extensibleBody(sub: number, f: Fmt = {}): Buffer {
  const b = Buffer.concat([fmtBody({ ...f, code: 0xfffe }), Buffer.alloc(24)]);
  b.writeUInt16LE(22, 16); // cbSize
  b.writeUInt16LE(f.bits ?? 24, 18); // valid bits
  b.writeUInt32LE(3, 20); // channel mask: FL | FR
  b.writeUInt16LE(sub, 24);
  b.write("\x00\x00\x00\x00\x10\x00\x80\x00\x00\xaa\x00\x38\x9b\x71", 26, "latin1"); // rest of the KSDATAFORMAT GUID
  return b;
}

/** A WAV file from its chunks, after the 12-byte RIFF/WAVE header. */
function wav(...chunks: Buffer[]): Blob {
  const body = Buffer.concat(chunks);
  const riff = Buffer.alloc(12);
  riff.write("RIFF", 0, "latin1");
  riff.writeUInt32LE(4 + body.length, 4);
  riff.write("WAVE", 8, "latin1");
  return new Blob([riff, body]);
}

const samples = (n: number) => new Uint8Array(n);

test.describe("readWavFormat finds fmt and data", () => {
  test("a plain 44-byte header", async () => {
    expect(await readWavFormat(wav(chunk("fmt ", fmtBody()), chunk("data", samples(600))))).toEqual({
      kind: "int",
      bytes: 3,
      channels: 2,
      sampleRate: 48000,
      dataStart: 44,
      dataBytes: 600,
      littleEndian: true,
      unsigned8: false,
    });
  });

  test("fmt after bext, LIST and JUNK chunks", async () => {
    const before = [chunk("bext", samples(602)), chunk("LIST", samples(26)), chunk("JUNK", samples(28))];
    const file = wav(...before, chunk("fmt ", fmtBody()), chunk("data", samples(60)));
    const skipped = before.reduce((n, c) => n + c.length, 0);
    expect(await readWavFormat(file)).toMatchObject({ kind: "int", bytes: 3, dataStart: 12 + skipped + 24 + 8 });
  });

  test("an odd-sized chunk is followed by a pad byte", async () => {
    const file = wav(chunk("LIST", samples(3)), chunk("fmt ", fmtBody()), chunk("data", samples(6)));
    // 12 RIFF + (8 + 3 + 1 pad) LIST + 24 fmt + 8 data head
    expect(await readWavFormat(file)).toMatchObject({ dataStart: 56, dataBytes: 6 });
  });

  test("a fmt chunk longer than 40 bytes still finds the data after it", async () => {
    const long = Buffer.concat([fmtBody(), Buffer.alloc(50)]);
    expect(await readWavFormat(wav(chunk("fmt ", long), chunk("data", samples(6))))).toMatchObject({
      kind: "int",
      dataStart: 12 + 8 + 66 + 8,
    });
  });

  test("a chunk after data doesn't count as samples", async () => {
    const file = wav(chunk("fmt ", fmtBody()), chunk("data", samples(60)), chunk("LIST", samples(100)));
    expect(await readWavFormat(file)).toMatchObject({ dataStart: 44, dataBytes: 60 });
  });
});

test.describe("readWavFormat reads the sample format", () => {
  for (const bits of [8, 16, 24, 32]) {
    test(`${bits}-bit integer`, async () => {
      const file = wav(chunk("fmt ", fmtBody({ bits })), chunk("data", samples((bits / 8) * 2 * 4)));
      expect(await readWavFormat(file)).toMatchObject({ kind: "int", bytes: bits / 8 });
    });
  }

  for (const bits of [32, 64]) {
    test(`${bits}-bit float`, async () => {
      const file = wav(chunk("fmt ", fmtBody({ code: 3, bits })), chunk("data", samples((bits / 8) * 2 * 4)));
      expect(await readWavFormat(file)).toMatchObject({ kind: "float", bytes: bits / 8 });
    });
  }

  test("mono and other sample rates", async () => {
    const file = wav(chunk("fmt ", fmtBody({ channels: 1, rate: 96000, bits: 16 })), chunk("data", samples(8)));
    expect(await readWavFormat(file)).toMatchObject({ kind: "int", bytes: 2, channels: 1, sampleRate: 96000 });
  });

  test("WAVE_FORMAT_EXTENSIBLE with a PCM SubFormat is integer", async () => {
    const file = wav(chunk("fmt ", extensibleBody(1)), chunk("data", samples(12)));
    expect(await readWavFormat(file)).toMatchObject({ kind: "int", bytes: 3, channels: 2, dataStart: 12 + 48 + 8 });
  });

  test("WAVE_FORMAT_EXTENSIBLE with a float SubFormat is float", async () => {
    const file = wav(chunk("fmt ", extensibleBody(3, { bits: 32 })), chunk("data", samples(16)));
    expect(await readWavFormat(file)).toMatchObject({ kind: "float", bytes: 4 });
  });
});

test.describe("readWavFormat trusts the file length when the data size is wrong", () => {
  test("a streamed WAV with data size 0", async () => {
    expect(await readWavFormat(wav(chunk("fmt ", fmtBody()), chunk("data", samples(60), 0)))).toMatchObject({
      dataBytes: 60,
    });
  });

  test("a streamed WAV with data size 0xFFFFFFFF", async () => {
    const file = wav(chunk("fmt ", fmtBody()), chunk("data", samples(60), 0xffffffff));
    expect(await readWavFormat(file)).toMatchObject({ dataBytes: 60 });
  });

  test("a data size past the end of a truncated file", async () => {
    expect(await readWavFormat(wav(chunk("fmt ", fmtBody()), chunk("data", samples(60), 6000)))).toMatchObject({
      dataBytes: 60,
    });
  });

  test("a data chunk shorter than one frame has 0 data bytes", async () => {
    expect(await readWavFormat(wav(chunk("fmt ", fmtBody()), chunk("data", samples(4))))).toMatchObject({
      dataBytes: 0,
    });
  });

  test("a partial last frame is dropped", async () => {
    // 6-byte frames (24-bit stereo): 64 bytes is 10 frames and 4 stray bytes.
    expect(await readWavFormat(wav(chunk("fmt ", fmtBody()), chunk("data", samples(64))))).toMatchObject({
      dataBytes: 60,
    });
  });
});

test.describe("readWavFormat returns null for what it can't read", () => {
  const nul = async (file: Blob) => expect(await readWavFormat(file)).toBeNull();

  test("an empty file", () => nul(new Blob([])));
  test("a file shorter than the RIFF header", () => nul(new Blob([Buffer.from("RIFF\x00\x00", "latin1")])));
  test("an MP3 (ID3 header)", () => nul(new Blob([Buffer.from("ID3\x04\x00\x00\x00\x00\x00\x00WAVEfmt ", "latin1")])));
  test("a big-endian RIFX file", async () => {
    const file = Buffer.from(await wav(chunk("fmt ", fmtBody()), chunk("data", samples(6))).arrayBuffer());
    file.write("RIFX", 0, "latin1");
    await nul(new Blob([file]));
  });
  test("a RIFF file that isn't WAVE (AVI)", async () => {
    const file = Buffer.from(await wav(chunk("fmt ", fmtBody()), chunk("data", samples(6))).arrayBuffer());
    file.write("AVI ", 8, "latin1");
    await nul(new Blob([file]));
  });
  test("RIFF/WAVE with no chunks", () => nul(wav()));
  test("no data chunk", () => nul(wav(chunk("fmt ", fmtBody()))));
  test("no fmt chunk", () => nul(wav(chunk("data", samples(60)))));
  test("data before fmt", () => nul(wav(chunk("data", samples(60)), chunk("fmt ", fmtBody()))));
  test("a chunk header cut off at the end", () =>
    nul(wav(chunk("fmt ", fmtBody()), Buffer.from("data\x10\x00", "latin1"))));
  test("a fmt chunk cut off before 16 bytes", () => nul(wav(Buffer.concat([chunk("fmt ", fmtBody()).subarray(0, 18)]))));
  test("a fmt chunk that says it's shorter than 16 bytes", () =>
    nul(wav(chunk("fmt ", fmtBody().subarray(0, 14)), chunk("data", samples(6)))));
  test("a chunk size past the end of the file, before fmt", () =>
    nul(wav(chunk("JUNK", samples(4), 1000), chunk("fmt ", fmtBody()), chunk("data", samples(6)))));
  test("compressed (ADPCM)", () =>
    nul(wav(chunk("fmt ", fmtBody({ code: 2, bits: 4, blockAlign: 1 })), chunk("data", samples(6)))));
  test("WAVE_FORMAT_EXTENSIBLE with a compressed SubFormat", () =>
    nul(wav(chunk("fmt ", extensibleBody(2)), chunk("data", samples(6)))));
  test("WAVE_FORMAT_EXTENSIBLE without its SubFormat", () =>
    nul(wav(chunk("fmt ", extensibleBody(1).subarray(0, 18)), chunk("data", samples(6)))));
  test("16-bit float", () => nul(wav(chunk("fmt ", fmtBody({ code: 3, bits: 16 })), chunk("data", samples(8)))));
  test("40-bit integer", () => nul(wav(chunk("fmt ", fmtBody({ bits: 40 })), chunk("data", samples(10)))));
  test("12-bit samples padded to 2 bytes", () =>
    nul(wav(chunk("fmt ", fmtBody({ bits: 12, blockAlign: 4 })), chunk("data", samples(8)))));
  test("a block align that doesn't match channels × bytes", () =>
    nul(wav(chunk("fmt ", fmtBody({ blockAlign: 8 })), chunk("data", samples(8)))));
  test("zero channels", () => nul(wav(chunk("fmt ", fmtBody({ channels: 0, blockAlign: 0 })), chunk("data", samples(6)))));
  test("a sample rate of 0", () => nul(wav(chunk("fmt ", fmtBody({ rate: 0 })), chunk("data", samples(6)))));
});
