// Download all's zip (#384): names, CRC-32, dates and layout. zip-writer.spec.ts proves real readers open the result.
import { expect, test } from "@playwright/test";
import { crc32, dosDateTime, entryName, entryNames, MAX32, numbered, zipFileName, zipLayout, zipProgressLine, zipStoppedLine } from "../src/lib/zip-rules";

test("the zip is named after the project, minus what file systems refuse", () => {
  expect(zipFileName("Paper Lanterns")).toBe("Paper Lanterns.zip");
  expect(zipFileName(`AC/DC: "Live" <2026>?|*`)).toBe("ACDC Live 2026.zip");
  expect(zipFileName("  Café   mix\tone ")).toBe("Café mix one.zip");
  expect(zipFileName("Ends with dots... ")).toBe("Ends with dots.zip");
  expect(zipFileName("")).toBe("Delivery.zip");
  expect(zipFileName("///")).toBe("Delivery.zip");
  expect(zipFileName("...")).toBe("Delivery.zip");
});

test("an entry keeps its released name exactly, but can't point outside the folder", () => {
  expect(entryName("low_tide_master (final).wav")).toBe("low_tide_master (final).wav");
  expect(entryName("Café – mix.flac")).toBe("Café – mix.flac");
  expect(entryName("../../etc/passwd")).toBe(".._.._etc_passwd");
  expect(entryName("C:\\Windows\\x.wav")).toBe("C:_Windows_x.wav");
  expect(entryName("/abs.wav")).toBe("_abs.wav");
  expect(entryName("a\u0000b\nc.wav")).toBe("a_b_c.wav");
  expect(entryName("..")).toBe("_");
  expect(entryName(".")).toBe("_");
  expect(entryName("")).toBe("file");
  expect(entryName(".hidden")).toBe(".hidden");
  expect(entryName("\ud800.wav")).toBe("\ufffd.wav");
});

test("a numbered name puts the number before the extension", () => {
  expect(numbered("mix.wav", 2)).toBe("mix (2).wav");
  expect(numbered("mix.final.wav", 3)).toBe("mix.final (3).wav");
  expect(numbered("README", 2)).toBe("README (2)");
  expect(numbered(".env", 2)).toBe(".env (2)");
});

test("clashing names: the later file gets (2), (3)…, ignoring case, skipping names already in use", () => {
  expect(entryNames(["mix.wav", "mix.wav", "notes.pdf", "mix.wav"])).toEqual(["mix.wav", "mix (2).wav", "notes.pdf", "mix (3).wav"]);
  expect(entryNames(["Mix.WAV", "mix.wav"])).toEqual(["Mix.WAV", "mix (2).wav"]);
  // A file really called "mix (2).wav" keeps its name; the clash skips to (3).
  expect(entryNames(["mix.wav", "mix.wav", "mix (2).wav"])).toEqual(["mix.wav", "mix (3).wav", "mix (2).wav"]);
  // Names that only clash once cleaned.
  expect(entryNames(["a/b.wav", "a_b.wav"])).toEqual(["a_b.wav", "a_b (2).wav"]);
  expect(entryNames([])).toEqual([]);
});

test("CRC-32 matches the standard check value, fed whole or in pieces", () => {
  const bytes = new TextEncoder().encode("123456789");
  expect(crc32(bytes)).toBe(0xcbf43926);
  expect(crc32(bytes.subarray(4), crc32(bytes.subarray(0, 4)))).toBe(0xcbf43926);
  expect(crc32(new Uint8Array())).toBe(0);
});

test("DOS dates: local time in 2-second steps, clamped to 1980-2107", () => {
  const { date, time } = dosDateTime(new Date(2026, 11, 8, 14, 2, 31));
  expect(date).toBe(((2026 - 1980) << 9) | (12 << 5) | 8);
  expect(time).toBe((14 << 11) | (2 << 5) | 15);
  expect(dosDateTime(new Date(1970, 0, 1)).date >> 9).toBe(0);
  expect(dosDateTime(new Date(2200, 0, 1)).date >> 9).toBe(127);
});

test("layout: offsets and total add up; plain records under 4 GB", () => {
  const l = zipLayout([
    { name: "a.wav", size: 10 },
    { name: "b.pdf", size: 0 },
  ]);
  // local header 30 + name 5, data, descriptor 16
  expect(l.entries.map((e) => e.offset)).toEqual([0, 30 + 5 + 10 + 16]);
  expect(l.centralOffset).toBe(2 * (30 + 5 + 16) + 10);
  expect(l.centralSize).toBe(2 * (46 + 5));
  expect(l.zip64End).toBe(false);
  expect(l.total).toBe(l.centralOffset + l.centralSize + 22);
  expect(l.entries.every((e) => !e.zip64)).toBe(true);
});

test("layout: a file of 4 GB or more, or an offset past it, needs ZIP64", () => {
  const big = zipLayout([{ name: "stems.zip", size: MAX32 }, { name: "after.wav", size: 1 }]);
  expect(big.entries.map((e) => e.zip64)).toEqual([true, false]);
  expect(big.entries[1].offset).toBe(30 + 9 + 20 + MAX32 + 24);
  expect(big.zip64End).toBe(true);
  // central: big entry 46+9 + extra (4+16); far entry 46+9 + extra (4+8)
  expect(big.centralSize).toBe(46 + 9 + 20 + (46 + 9 + 12));
  expect(big.total).toBe(big.centralOffset + big.centralSize + 56 + 20 + 22);
  // UTF-8 names count in bytes
  expect(zipLayout([{ name: "é", size: 0 }]).entries[0].name.length).toBe(2);
});

test("layout refuses a size that isn't a whole number of bytes", () => {
  expect(() => zipLayout([{ name: "x", size: -1 }])).toThrow();
  expect(() => zipLayout([{ name: "x", size: 1.5 }])).toThrow();
});

test("progress line: which file of how many, and how far", () => {
  const mb = (n: number) => `${n} MB`;
  expect(zipProgressLine(2, 7, 14, 30, mb)).toBe("3 of 7 files · 14 MB of 30 MB");
  expect(zipProgressLine(0, 1, 0, 5, mb)).toBe("1 of 1 file · 0 MB of 5 MB");
  // the end records are written after the last file: never "8 of 7"
  expect(zipProgressLine(7, 7, 30, 30, mb)).toBe("7 of 7 files · 30 MB of 30 MB");
});

test("stopped line: the file it stopped at, and why in plain words", () => {
  expect(zipStoppedLine(3, 7, "northbound_mix1.mp3", { kind: "network" })).toBe(
    "The zip stopped at file 4 of 7 (northbound_mix1.mp3): the connection dropped. Nothing was saved. Try again, or take the files one at a time below.",
  );
  expect(zipStoppedLine(0, 2, "a.wav", { kind: "refused", message: "These files are no longer available. Reload the page." })).toBe(
    "The zip stopped at file 1 of 2 (a.wav): These files are no longer available. Reload the page. Nothing was saved.",
  );
  expect(zipStoppedLine(1, 2, "b.wav", { kind: "short" })).toContain("the file didn't arrive whole");
  expect(zipStoppedLine(1, 2, "b.wav", { kind: "disk" })).toContain("your computer couldn't save it");
  // nothing was read: no file to name, just the way that still works
  expect(zipStoppedLine(0, 2, "a.wav", { kind: "start" })).toBe("This browser couldn't save a zip. Take the files one at a time below.");
});
