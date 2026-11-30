// readAudioTags reads embedded tags from WAV, AIFF, MP3, FLAC and M4A (#327). Values come back exactly as stored,
// only the header regions are read, and nothing it can't read throws.
import { expect, test } from "@playwright/test";
import { imageInfo, MAX_READS, MAX_TEXT_CHARS, readAudioTags, riffInfoText } from "../src/lib/audio-tags";
import { blobReader } from "../src/lib/audio-content";
import { chunk as aiffChunk, commBody, form, ssndBody } from "./aiff-builder";
import {
  apic,
  blob,
  bmp,
  box,
  bytes,
  dataAtom,
  flac,
  flacBlock,
  flacPicture,
  freeform,
  frame,
  gif,
  id3,
  id3Frames,
  infoList,
  jpeg,
  latin1,
  m4a,
  mpegAudio,
  pic,
  png,
  rf64,
  riffChunk,
  streamInfo,
  textBody,
  textItem,
  trkn,
  unsync,
  utf8,
  vorbisComment,
  wav,
  wavFmt,
  webp,
} from "./tag-builders";

const read = (b: Buffer) => readAudioTags(blob(b));

/** A Blob that records every slice taken of it, to prove only header regions are read. */
class SpyBlob extends Blob {
  readonly reads: number[] = [];
  slice(start?: number, end?: number, type?: string): Blob {
    this.reads.push(Math.min(end ?? this.size, this.size) - (start ?? 0));
    return super.slice(start, end, type);
  }
  get bytesRead() {
    return this.reads.reduce((a, b) => a + b, 0);
  }
}

const allFields = (v: 3 | 4) =>
  id3Frames(
    v,
    { id: "TIT2", body: textBody(0, "Night Drive") },
    { id: "TPE1", body: textBody(0, "The Examples") },
    { id: "TALB", body: textBody(0, "Demo Album") },
    { id: "TPE2", body: textBody(0, "Various") },
    { id: "TRCK", body: textBody(0, "1/12") },
    { id: v === 4 ? "TDRC" : "TYER", body: textBody(0, "2026") },
    { id: "TCON", body: textBody(0, "(17)") },
    { id: "TSRC", body: textBody(0, "not-an-isrc") },
    { id: "TCOM", body: textBody(0, "A. Writer") },
    { id: "TCOP", body: textBody(0, "(P) 2026 RG") },
  );

const ALL = {
  title: "Night Drive",
  artist: "The Examples",
  album: "Demo Album",
  albumArtist: "Various",
  trackNumber: "1/12",
  date: "2026",
  genre: "(17)",
  isrc: "not-an-isrc",
  composer: "A. Writer",
  copyright: "(P) 2026 RG",
};

test.describe("MP3 (ID3v2)", () => {
  test("every field from a v2.3 and a v2.4 tag, kept exactly as stored", async () => {
    expect(await read(bytes(allFields(3), mpegAudio()))).toEqual(ALL);
    expect(await read(bytes(allFields(4), mpegAudio()))).toEqual(ALL);
  });

  test("no tags, only some fields, and files it can't read give what's there, never throw", async () => {
    expect(await read(mpegAudio())).toEqual({});
    expect(await read(bytes(id3Frames(3, { id: "TIT2", body: textBody(0, "Only a title") }), mpegAudio()))).toEqual({
      title: "Only a title",
    });
    for (const junk of [Buffer.alloc(0), Buffer.from("ID3"), Buffer.alloc(5000, 0xff), Buffer.from("ID3\x09\0\0\0\0\0\x10")]) {
      expect(await read(junk)).toEqual({});
    }
  });

  test("whitespace, odd punctuation and invalid values are not cleaned up", async () => {
    const tag = id3Frames(
      4,
      { id: "TIT2", body: textBody(3, "  Song (Final) v3 FINAL  ") },
      { id: "TRCK", body: textBody(3, "01") },
      { id: "TSRC", body: textBody(3, "us-xxx-26-00001") },
      { id: "TDRC", body: textBody(3, "2026-13-45") },
    );
    expect(await read(tag)).toEqual({ title: "  Song (Final) v3 FINAL  ", trackNumber: "01", isrc: "us-xxx-26-00001", date: "2026-13-45" });
  });

  test("ISRC from a TXXX frame named ISRC (any case, v2.2 TXX too); TSRC wins wherever it is; other TXXX are ignored", async () => {
    const txxx = (description: string, value: string, id = "TXXX") => ({ id, body: textBody(3, description, value) });
    expect(await read(id3Frames(4, txxx("UPC", "123"), txxx("ISRC", "GBXYZ2600001")))).toEqual({ isrc: "GBXYZ2600001" });
    expect(await read(id3Frames(3, txxx("isrc", "gb-xyz ")))).toEqual({ isrc: "gb-xyz " }); // as stored
    expect(await read(id3Frames(2, txxx("ISRC", "GBXYZ2600002", "TXX")))).toEqual({ isrc: "GBXYZ2600002" });
    const both = [txxx("ISRC", "FROM-TXXX"), { id: "TSRC", body: textBody(3, "FROM-TSRC") }];
    expect(await read(id3Frames(4, ...both))).toEqual({ isrc: "FROM-TSRC" });
    expect(await read(id3Frames(4, ...both.reverse()))).toEqual({ isrc: "FROM-TSRC" });
    expect(await read(id3Frames(4, txxx("ISRC", "")))).toEqual({}); // empty: not a field it has
    expect(await read(id3Frames(4, { id: "TXXX", body: textBody(3, "ISRC") }))).toEqual({}); // no value
    expect(await read(id3Frames(4, txxx("TRACKTOTAL", "12"), txxx("ORGANIZATION", "Label")))).toEqual({});
  });

  test("each text encoding is decoded as declared: Latin-1, UTF-16 with either BOM, UTF-16BE, UTF-8", async () => {
    const leBom = bytes([1, 0xff, 0xfe], Buffer.from("Ærø ♫", "utf16le"));
    const beBom = bytes([1, 0xfe, 0xff], Buffer.from("Ærø ♫", "utf16le").swap16());
    const cases: [Buffer, string][] = [
      [textBody(0, "Ærø"), "Ærø"],
      [leBom, "Ærø ♫"],
      [beBom, "Ærø ♫"],
      [textBody(2, "東京 ♫"), "東京 ♫"],
      [textBody(3, "Café 東京 🎧"), "Café 東京 🎧"],
      [bytes(textBody(1, "trailing nul"), [0, 0]), "trailing nul"],
    ];
    for (const [body, want] of cases) {
      expect(await read(id3Frames(4, { id: "TIT2", body })), want).toEqual({ title: want });
    }
    // Latin-1 bytes 0x80–0x9F are C1 controls in ISO-8859-1, not Windows-1252 punctuation.
    expect(await read(id3Frames(3, { id: "TIT2", body: bytes([0], [0x41, 0x93]) }))).toEqual({ title: "A\u0093" });
  });

  test("several values in one v2.4 frame are joined with '; '", async () => {
    const tag = id3Frames(4, { id: "TPE1", body: textBody(3, "A", "B", "") }, { id: "TCON", body: textBody(1, "Rock", "Pop") });
    expect(await read(tag)).toEqual({ artist: "A; B", genre: "Rock; Pop" });
  });

  test("v2.2 three-character frames", async () => {
    const tag = id3Frames(
      2,
      { id: "TT2", body: textBody(0, "Old Tag") },
      { id: "TP1", body: textBody(0, "Artist") },
      { id: "TRK", body: textBody(0, "3/9") },
      { id: "TYE", body: textBody(0, "1999") },
      { id: "PIC", body: pic("PNG", 3, png(500, 400)) },
    );
    expect(await read(tag)).toEqual({
      title: "Old Tag",
      artist: "Artist",
      trackNumber: "3/9",
      date: "1999",
      artwork: { format: "PNG", width: 500, height: 400, bytes: png(1, 1).length },
    });
  });

  test("TDRC wins over TYER whichever comes first; otherwise the first frame of a kind wins", async () => {
    const yearFirst = id3Frames(4, { id: "TYER", body: textBody(0, "2025") }, { id: "TDRC", body: textBody(0, "2026-01-02") });
    expect(await read(yearFirst)).toEqual({ date: "2026-01-02" });
    const twice = id3Frames(3, { id: "TIT2", body: textBody(0, "First") }, { id: "TIT2", body: textBody(0, "Second") });
    expect(await read(twice)).toEqual({ title: "First" });
  });

  test("a frame that runs past the tag, or a broken frame id, ends the walk with what came before", async () => {
    const good = frame(3, { id: "TIT2", body: textBody(0, "Kept") });
    const tooLong = frame(3, { id: "TPE1", body: textBody(0, "Lost"), size: 5000 });
    expect(await read(bytes(id3(3, bytes(good, tooLong)), mpegAudio()))).toEqual({ title: "Kept" });
    const broken = bytes("tpe1", [0, 0, 0, 5, 0, 0], textBody(0, "Lost"));
    expect(await read(id3(3, bytes(good, broken)))).toEqual({ title: "Kept" });
    // Padding after the frames.
    expect(await read(id3(3, bytes(good, Buffer.alloc(200))))).toEqual({ title: "Kept" });
  });

  test("a file cut off inside its tag gives the frames that are whole", async () => {
    const tag = allFields(3);
    // 10-byte header, TIT2 (10 + 12), TPE1 (10 + 13), then 5 bytes of TALB.
    expect(await read(tag.subarray(0, 60))).toEqual({ title: "Night Drive", artist: "The Examples" });
  });

  test("compressed and encrypted frames are skipped; grouping and data-length bytes are stepped over", async () => {
    const v3 = id3Frames(
      3,
      { id: "TIT2", body: textBody(0, "zipped"), flags: 0x80 },
      { id: "TPE1", body: textBody(0, "locked"), flags: 0x40 },
      { id: "TALB", body: bytes([7], textBody(0, "Grouped")), flags: 0x20 },
    );
    expect(await read(v3)).toEqual({ album: "Grouped" });
    const body = textBody(3, "With length");
    const v4 = id3Frames(
      4,
      { id: "TIT2", body: textBody(3, "zipped"), flags: 0x08 | 0x01 },
      { id: "TPE1", body: bytes([0, 0, 0, body.length], body), flags: 0x01 },
    );
    expect(await read(v4)).toEqual({ artist: "With length" });
  });

  test("extended headers are skipped (v2.3 size excludes itself, v2.4 includes it)", async () => {
    const f = frame(3, { id: "TIT2", body: textBody(0, "After ext") });
    expect(await read(id3(3, bytes([0, 0, 0, 6], Buffer.alloc(6), f), { flags: 0x40 }))).toEqual({ title: "After ext" });
    const f4 = frame(4, { id: "TIT2", body: textBody(0, "After ext") });
    expect(await read(id3(4, bytes([0, 0, 0, 6], [1, 0], f4), { flags: 0x40 }))).toEqual({ title: "After ext" });
  });

  test("unsynchronisation is undone: a whole v2.3 tag, and a v2.4 frame", async () => {
    // ÿ is 0xFF in Latin-1, so the text itself needs unsynchronising.
    const v3 = id3(3, unsync(frame(3, { id: "TIT2", body: textBody(0, "ÿÿ Title") })), { flags: 0x80 });
    expect(await read(v3)).toEqual({ title: "ÿÿ Title" });
    const v4 = id3Frames(4, { id: "TIT2", body: unsync(textBody(0, "ÿÿ Title")), flags: 0x02 });
    expect(await read(v4)).toEqual({ title: "ÿÿ Title" });
  });

  test(`values are cut at ${MAX_TEXT_CHARS} characters, without splitting a character`, async () => {
    const long = "🎧".repeat(MAX_TEXT_CHARS + 500);
    const tags = await read(id3Frames(4, { id: "TIT2", body: textBody(3, long) }));
    expect(Array.from(tags.title ?? "")).toHaveLength(MAX_TEXT_CHARS);
    expect(tags.title).toBe("🎧".repeat(MAX_TEXT_CHARS));
  });

  test("artwork: the front cover over other pictures, with format and pixel size from the image", async () => {
    const tag = id3Frames(
      3,
      { id: "APIC", body: apic("image/png", 4, png(100, 100), "back") },
      { id: "APIC", body: apic("image/jpeg", 3, jpeg(3000, 2000, 30_000), "front") },
    );
    expect(await read(tag)).toEqual({ artwork: { format: "JPEG", width: 3000, height: 2000, bytes: jpeg(1, 1, 30_000).length } });
    // No front cover: the first picture.
    const others = id3Frames(3, { id: "APIC", body: apic("image/gif", 0, gif(64, 32)) }, { id: "APIC", body: apic("image/png", 4, png(1, 1)) });
    expect((await read(others)).artwork).toEqual({ format: "GIF", width: 64, height: 32, bytes: gif(1, 1).length });
  });

  test("artwork whose bytes aren't a known image: the declared MIME type, as stored, and no size", async () => {
    const tag = id3Frames(4, { id: "APIC", body: apic("image/x-weird", 3, Buffer.alloc(50, 7), "ü", 3) });
    expect((await read(tag)).artwork).toEqual({ format: "image/x-weird", width: null, height: null, bytes: 50 });
  });

  test("oversized artwork: a 30 MB picture is measured from its first bytes, not read", async () => {
    const image = bytes(jpeg(6000, 6000), Buffer.alloc(30 * 1024 * 1024));
    const file = new SpyBlob([new Uint8Array(bytes(id3Frames(3, { id: "TIT2", body: textBody(0, "Big") }, { id: "APIC", body: apic("image/jpeg", 3, image) }), mpegAudio()))]);
    expect(await readAudioTags(file)).toEqual({ title: "Big", artwork: { format: "JPEG", width: 6000, height: 6000, bytes: image.length } });
    expect(file.bytesRead).toBeLessThan(64 * 1024);
  });

  test("a picture description too long to read past gives no artwork, and the text frames still read", async () => {
    const tag = id3Frames(3, { id: "APIC", body: apic("image/png", 3, png(9, 9), "x".repeat(10_000)) }, { id: "TIT2", body: textBody(0, "Still here") });
    expect(await read(tag)).toEqual({ title: "Still here" });
  });
});

test.describe("WAV (RIFF INFO and ID3 chunk)", () => {
  const data = riffChunk("data", Buffer.alloc(4000));

  test("RIFF INFO fields; INFO's ISRC (which means 'source') is not read", async () => {
    const info = infoList([
      ["INAM", latin1("Night Drive\0")],
      ["IART", latin1("The Examples")],
      ["IPRD", latin1("Demo Album")],
      ["ITRK", latin1("1/12")],
      ["ICRD", latin1("2026-11-30")],
      ["IGNR", latin1("Rock")],
      ["IMUS", latin1("A. Writer")],
      ["ICOP", latin1("(C) RG")],
      ["ISRC", latin1("Tape 3")],
      ["ICMT", latin1("a comment")],
    ]);
    expect(await read(wav(wavFmt(), info, data))).toEqual({
      title: "Night Drive",
      artist: "The Examples",
      album: "Demo Album",
      trackNumber: "1/12",
      date: "2026-11-30",
      genre: "Rock",
      composer: "A. Writer",
      copyright: "(C) RG",
    });
  });

  test("no tags at all", async () => {
    expect(await read(wav(wavFmt(), data))).toEqual({});
  });

  test("RIFF INFO: ASCII kept; UTF-8 kept; other unambiguous non-ASCII kept; ambiguous left out", async () => {
    const info = infoList([
      ["INAM", latin1("Plain ASCII")],
      ["IART", latin1("Café")], // 0xE9: Windows-1252 only (not UTF-8, not Shift-JIS)
      ["IPRD", utf8("Café")], // valid UTF-8, so UTF-8 wins over Windows-1252 "CafÃ©"
      ["IGNR", Buffer.from("836583588367", "hex")], // Shift-JIS "テスト" or Windows-1252 "ƒeƒXƒg": left out
    ]);
    expect(await read(wav(wavFmt(), info, data))).toEqual({ title: "Plain ASCII", artist: "Café", album: "Café" });
  });

  test("an ID3 chunk after the audio wins over INFO, and INFO fills the gaps", async () => {
    const tag = id3Frames(4, { id: "TIT2", body: textBody(3, "Título") }, { id: "APIC", body: apic("image/png", 3, png(1400, 1400)) });
    const file = wav(wavFmt(), infoList([["INAM", latin1("Old title")], ["IART", latin1("Artist")]]), data, riffChunk("id3 ", tag));
    expect(await read(file)).toEqual({
      title: "Título",
      artist: "Artist",
      artwork: { format: "PNG", width: 1400, height: 1400, bytes: png(1, 1).length },
    });
    // Upper-case chunk id, and an odd-sized chunk before it (pad byte).
    const odd = wav(wavFmt(), riffChunk("JUNK", Buffer.alloc(3)), data, riffChunk("ID3 ", tag));
    expect((await read(odd)).title).toBe("Título");
  });

  test("only chunk headers and tag bodies are read, never the samples", async () => {
    const big = riffChunk("data", Buffer.alloc(20 * 1024 * 1024));
    const file = new SpyBlob([new Uint8Array(wav(wavFmt(), big, riffChunk("id3 ", id3Frames(3, { id: "TIT2", body: textBody(0, "End") }))))]);
    expect(await readAudioTags(file)).toEqual({ title: "End" });
    expect(file.bytesRead).toBeLessThan(4096);
  });

  test("a LIST that isn't INFO, and an INFO entry cut off by the end of the file", async () => {
    const adtl = riffChunk("LIST", bytes("adtl", riffChunk("labl", Buffer.alloc(8))));
    expect(await read(wav(wavFmt(), adtl, data))).toEqual({});
    const cut = wav(wavFmt(), data, infoList([["INAM", latin1("Truncated title")]]));
    expect(await read(cut.subarray(0, cut.length - 5))).toEqual({ title: "Truncated t" }); // pad byte and "itle" cut
  });
});

test.describe("RF64 and BW64 WAVs", () => {
  test("tags after a data chunk whose size is in ds64 (odd size, so a pad byte)", async () => {
    const tag = riffChunk("id3 ", id3Frames(3, { id: "TIT2", body: textBody(0, "Long take") }));
    const info = infoList([["IART", latin1("Artist")]]);
    expect(await read(rf64("RF64", 4001, tag, info))).toEqual({ title: "Long take", artist: "Artist" });
    expect(await read(rf64("BW64", 4000, tag))).toEqual({ title: "Long take" });
  });

  test("a wrong ds64 data size walks the samples as chunk headers: no tags, no throw, within the read budget", async () => {
    // Silence: every 8 bytes reads as a chunk header with id "\0\0\0\0" and size 0, so the second walk would take ~5000
    // header reads, more than MAX_READS and fewer than the walker's own cap: only the budget stops it.
    const samples = Buffer.alloc(40_000);
    const ds64 = Buffer.alloc(28); // data size 0
    const file = new SpyBlob([
      new Uint8Array(bytes("RF64", [0xff, 0xff, 0xff, 0xff], "WAVE", riffChunk("ds64", ds64), wavFmt(), "data", [0xff, 0xff, 0xff, 0xff], samples)),
    ]);
    expect(await readAudioTags(file)).toEqual({});
    expect(file.reads.length).toBeLessThanOrEqual(MAX_READS);
    expect(file.reads.length).toBeGreaterThan(MAX_READS - 10); // it really walked the samples
  });
});

test.describe("riffInfoText: RIFF INFO declares no encoding", () => {
  test("ASCII, with trailing NULs dropped", () => {
    expect(riffInfoText(latin1("Mix 3\0\0"))).toBe("Mix 3");
    expect(riffInfoText(latin1("\0\0"))).toBeUndefined();
  });

  test("non-ASCII that only one encoding reads cleanly is kept", () => {
    expect(riffInfoText(Buffer.from([0x42, 0x6a, 0xf6, 0x72, 0x6b]))).toBe("Björk"); // Windows-1252 only (Shift-JIS reads 0xF6 as a private-use character)
    expect(riffInfoText(Buffer.from([0x53, 0x65, 0xf1, 0x6f, 0x72, 0x96, 0x31]))).toBe("Señor–1"); // 0x96 is an en dash
  });

  test("valid UTF-8 wins over its Windows-1252 reading (RG, 2026-11-30)", () => {
    expect(riffInfoText(utf8("Björk"))).toBe("Björk"); // not "BjÃ¶rk"
    expect(riffInfoText(utf8("東京 Sigur Rós"))).toBe("東京 Sigur Rós");
    // Valid UTF-8 that reads as a control character falls back: Windows-1252 "AÂ…" (Shift-JIS can't end on 0x85).
    expect(riffInfoText(Buffer.from([0x41, 0xc2, 0x85]))).toBe("A\u00c2\u2026");
  });

  test("bytes that aren't UTF-8 and read as different text in Windows-1252 and Shift-JIS are left out", () => {
    expect(riffInfoText(Buffer.from("836583588367", "hex"))).toBeUndefined(); // Shift-JIS テスト or "ƒeƒXƒg"
  });

  test("bytes no encoding reads cleanly are left out", () => {
    // 0x81 is unassigned in Windows-1252 (a C1 control), and invalid alone in UTF-8 and Shift-JIS.
    expect(riffInfoText(Buffer.from([0x41, 0x81]))).toBeUndefined();
  });
});

test.describe("AIFF (ID3 chunk)", () => {
  test("an ID3 chunk after the sound data", async () => {
    const tag = id3Frames(3, { id: "TIT2", body: textBody(1, "AIFF title") }, { id: "TRCK", body: textBody(0, "2") });
    const file = form("AIFF", aiffChunk("COMM", commBody()), aiffChunk("SSND", ssndBody(Buffer.alloc(16))), aiffChunk("ID3 ", tag));
    expect(await read(file)).toEqual({ title: "AIFF title", trackNumber: "2" });
    const aifc = form("AIFC", aiffChunk("COMM", commBody({ compression: "NONE" })), aiffChunk("id3 ", tag), aiffChunk("SSND", ssndBody(Buffer.alloc(16))));
    expect(await read(aifc)).toEqual({ title: "AIFF title", trackNumber: "2" });
  });

  test("no ID3 chunk", async () => {
    expect(await read(form("AIFF", aiffChunk("NAME", Buffer.from("x")), aiffChunk("COMM", commBody())))).toEqual({});
  });
});

test.describe("FLAC (Vorbis comments, PICTURE)", () => {
  test("every field; keys in any case; several values joined", async () => {
    const comments = vorbisComment([
      "TITLE=Night Drive",
      "artist=A",
      "Artist=B",
      "ALBUM=Demo Album",
      "ALBUMARTIST=Various",
      "TRACKNUMBER=1/12",
      "DATE=2026",
      "GENRE=Rock",
      "ISRC=not-an-isrc",
      "COMPOSER=A. Writer",
      "COPYRIGHT=(P) 2026 RG",
      "COMMENT=ignored",
      "TRACKTOTAL=12",
      "noequals",
      "=novalue",
    ]);
    expect(await read(flac(streamInfo(), flacBlock(4, comments, true)))).toEqual({ ...ALL, genre: "Rock", artist: "A; B" });
  });

  test("'ALBUM ARTIST' with a space, UTF-8 values, and an empty value", async () => {
    const comments = vorbisComment(["ALBUM ARTIST=Sigur Rós", "TITLE=東京", "ARTIST="]);
    expect(await read(flac(streamInfo(), flacBlock(4, comments, true)))).toEqual({ albumArtist: "Sigur Rós", title: "東京" });
  });

  test("front-cover picture block; the block's declared size when the image isn't one we can measure", async () => {
    const back = flacBlock(6, flacPicture(4, "image/png", png(10, 10)));
    const front = flacBlock(6, flacPicture(3, "image/jpeg", jpeg(1200, 1200)));
    expect((await read(flac(streamInfo(), back, front, flacBlock(1, Buffer.alloc(100), true)))).artwork).toEqual({
      format: "JPEG",
      width: 1200,
      height: 1200,
      bytes: jpeg(1, 1).length,
    });
    const odd = flacBlock(6, flacPicture(3, "image/heic", Buffer.alloc(30), { width: 800, height: 600 }), true);
    expect((await read(flac(streamInfo(), odd))).artwork).toEqual({ format: "image/heic", width: 800, height: 600, bytes: 30 });
  });

  test("no comments; a comment block cut off; a comment longer than its block", async () => {
    expect(await read(flac(streamInfo(true)))).toEqual({});
    const file = flac(streamInfo(), flacBlock(4, vorbisComment(["TITLE=Kept", "ARTIST=Cut off here"]), true));
    expect(await read(file.subarray(0, file.length - 64 - 6))).toEqual({ title: "Kept" });
  });

  test("an ID3 tag in front of the FLAC: Vorbis comments win, ID3 fills the gaps", async () => {
    const tag = id3Frames(3, { id: "TIT2", body: textBody(0, "ID3 title") }, { id: "TPE1", body: textBody(0, "ID3 artist") });
    const file = bytes(tag, flac(streamInfo(), flacBlock(4, vorbisComment(["TITLE=FLAC title"]), true)));
    expect(await read(file)).toEqual({ title: "FLAC title", artist: "ID3 artist" });
  });
});

test.describe("M4A (MP4 ilst atoms)", () => {
  test("every field: text atoms, trkn as track/total, ISRC from the iTunes freeform atom", async () => {
    const file = m4a([
      textItem("\u00a9nam", "Night Drive"),
      textItem("\u00a9ART", "The Examples"),
      textItem("\u00a9alb", "Demo Album"),
      textItem("aART", "Various"),
      trkn(1, 12),
      textItem("\u00a9day", "2026"),
      textItem("\u00a9gen", "Rock"),
      freeform("com.apple.iTunes", "ISRC", "not-an-isrc"),
      freeform("com.apple.iTunes", "MOOD", "ignored"),
      textItem("\u00a9wrt", "A. Writer"),
      textItem("cprt", "(P) 2026 RG"),
    ]);
    expect(await read(file)).toEqual({ ...ALL, genre: "Rock" });
  });

  test("a track number with no total, UTF-16 text, several values, and cover art", async () => {
    const file = m4a([
      trkn(7, 0),
      box("\u00a9nam", dataAtom(2, Buffer.from("Søng", "utf16le").swap16())),
      textItem("\u00a9ART", "A", "B"),
      box("covr", dataAtom(14, png(1000, 1000)), dataAtom(13, jpeg(500, 500))),
    ]);
    expect(await read(file)).toEqual({
      trackNumber: "7",
      title: "Søng",
      artist: "A; B",
      artwork: { format: "PNG", width: 1000, height: 1000, bytes: png(1, 1).length },
    });
  });

  test("QuickTime-style meta (no version field)", async () => {
    expect(await read(m4a([textItem("\u00a9nam", "QT")], { quickTimeMeta: true }))).toEqual({ title: "QT" });
  });

  test("no udta/meta/ilst, and a truncated file", async () => {
    expect(await read(bytes(box("ftyp", "M4A "), box("moov", box("mvhd", Buffer.alloc(100)))))).toEqual({});
    const file = m4a([textItem("\u00a9nam", "Kept"), textItem("\u00a9ART", "Lost")]);
    expect(await read(file.subarray(0, file.length - 4))).toEqual({});
  });
});

test.describe("artwork formats and pixel sizes (imageInfo)", () => {
  const info = (b: Buffer, declared = "") => imageInfo(blobReader(blob(b)), declared);

  test("BMP, bottom-up and top-down", async () => {
    expect(await info(bmp(640, 480))).toEqual({ format: "BMP", width: 640, height: 480, bytes: 54 });
    expect(await info(bmp(640, -480))).toMatchObject({ width: 640, height: 480 });
  });

  test("WebP: lossy (VP8), lossless (VP8L) and extended (VP8X)", async () => {
    expect(await info(webp("VP8 ", 1000, 750))).toMatchObject({ format: "WebP", width: 1000, height: 750 });
    expect(await info(webp("VP8L", 3000, 3000))).toMatchObject({ format: "WebP", width: 3000, height: 3000 });
    expect(await info(webp("VP8X", 16383, 9000))).toMatchObject({ format: "WebP", width: 16383, height: 9000 });
  });

  test("JPEG with no frame header before the scan, and a cut-off header: format without a size", async () => {
    const noSof = bytes([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xda, 0, 2]);
    expect(await info(noSof)).toEqual({ format: "JPEG", width: null, height: null, bytes: noSof.length });
    const cut = jpeg(100, 100).subarray(0, 25);
    expect(await info(cut)).toMatchObject({ format: "JPEG", width: null, height: null });
  });

  test("bytes that are no image: the declared type, else unknown", async () => {
    expect(await info(Buffer.alloc(10), "image/avif")).toMatchObject({ format: "image/avif", width: null });
    expect(await info(Buffer.alloc(10))).toMatchObject({ format: "unknown" });
  });
});

test("a file built to need more than MAX_READS reads gives {} after at most that many", async () => {
  // 1000 ilst items of 20 empty atoms and a title each: within every per-loop cap, but ~22,000 reads in all. Without
  // the budget this would return the title.
  const items = Array.from({ length: 1000 }, () => box("\u00a9nam", ...Array.from({ length: 20 }, () => box("free")), dataAtom(1, utf8("Title"))));
  const file = new SpyBlob([new Uint8Array(m4a(items))]);
  expect(await readAudioTags(file)).toEqual({});
  expect(file.reads.length).toBeLessThanOrEqual(MAX_READS);
});
