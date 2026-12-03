// Starting a project from files (#328): track titles from file names, file-name order, the left-out note and the
// list's title check. E2E (new-project-files.spec.ts) drops files and uploads them; these cover the edge cases.
import { expect, test } from "@playwright/test";
import {
  MAX_UPLOADS_AT_ONCE,
  addFiles,
  badTitleMessage,
  compareFileNames,
  leftOutReason,
  startUploads,
  titleFromFileName,
} from "../src/lib/track-file-rules";

test("only the last extension is removed; a name without one stays whole", () => {
  expect(titleFromFileName("Headlights.wav")).toBe("Headlights");
  expect(titleFromFileName("Static bloom.final.flac")).toBe("Static bloom.final");
  expect(titleFromFileName("Mix v2.FINAL.WAV")).toBe("Mix v2.FINAL");
  expect(titleFromFileName("Headlights")).toBe("Headlights");
  expect(titleFromFileName("  Overpass (mix 4) .wav")).toBe("Overpass (mix 4)");
  expect(titleFromFileName(".wav")).toBe(".wav"); // nothing but an extension: the name as it is
});

test("a zero-padded leading track number and its spaces are removed", () => {
  expect(titleFromFileName("01 Headlights.wav")).toBe("Headlights");
  expect(titleFromFileName("007 Intro.aif")).toBe("Intro");
  expect(titleFromFileName("02   Overpass (mix 4).wav")).toBe("Overpass (mix 4)");
  expect(titleFromFileName("10 Outro.wav")).toBe("10 Outro"); // not padded: could be a title
  expect(titleFromFileName("0 Intro.wav")).toBe("0 Intro"); // one digit isn't padding
  expect(titleFromFileName("01Headlights.wav")).toBe("01Headlights"); // no separator
});

test("a number followed by -, _ or . and then a space or a non-digit is removed", () => {
  expect(titleFromFileName("1 - Intro.wav")).toBe("Intro");
  expect(titleFromFileName("01 - Intro.wav")).toBe("Intro");
  expect(titleFromFileName("12_Outro.wav")).toBe("Outro");
  expect(titleFromFileName("3. Coda.flac")).toBe("Coda");
  expect(titleFromFileName("4-Night drive.mp3")).toBe("Night drive");
  expect(titleFromFileName("5.Bridge.wav")).toBe("Bridge");
});

test("a number followed by a separator and a digit stays", () => {
  expect(titleFromFileName("1-800-273-8255.wav")).toBe("1-800-273-8255");
  expect(titleFromFileName("3.14.wav")).toBe("3.14");
  expect(titleFromFileName("2024-11-30 rough.wav")).toBe("2024-11-30 rough");
  expect(titleFromFileName("01_02 rough.wav")).toBe("01_02 rough");
});

test("a bare number and a space stays, so real titles survive", () => {
  expect(titleFromFileName("7 Rings.wav")).toBe("7 Rings");
  expect(titleFromFileName("99 Luftballons.mp3")).toBe("99 Luftballons");
  expect(titleFromFileName("1999.wav")).toBe("1999");
});

test("a name that is only a number keeps it", () => {
  expect(titleFromFileName("01.wav")).toBe("01");
  expect(titleFromFileName("7.wav")).toBe("7");
  expect(titleFromFileName("01 .wav")).toBe("01");
  expect(titleFromFileName("3. .wav")).toBe("3.");
});

test("titles are cut to 200 characters, counted as code points", () => {
  expect(titleFromFileName(`${"a".repeat(250)}.wav`)).toBe("a".repeat(200));
  expect(Array.from(titleFromFileName(`${"🎵".repeat(250)}.wav`))).toHaveLength(200);
  expect(titleFromFileName(`01 ${"b".repeat(199)} c.wav`)).toBe("b".repeat(199)); // cut, then trimmed
});

test("file names sort with numbers as numbers and case ignored", () => {
  const names = ["10 Outro.wav", "2 Verse.wav", "01 Intro.wav", "b side.wav", "A side.wav"];
  expect([...names].sort(compareFileNames)).toEqual(["01 Intro.wav", "2 Verse.wav", "10 Outro.wav", "A side.wav", "b side.wav"]);
  expect(compareFileNames("mix.wav", "mix.wav")).toBe(0);
  expect(compareFileNames("Mix.wav", "mix.wav")).not.toBe(0); // a stable order for names that differ only in case
});

const file = (name: string, size = 1, lastModified = 1) => ({ name, size, lastModified });

test("added files are sorted and go after the ones already listed, which keep their order", () => {
  const listed = [file("03 c.wav"), file("01 a.wav")]; // reordered by the engineer
  const out = addFiles(listed, [file("05 e.wav"), file("04 d.wav")]);
  expect(out.map((f) => f.name)).toEqual(["03 c.wav", "01 a.wav", "04 d.wav", "05 e.wav"]);
  expect(addFiles([], [file("b.wav"), file("a.wav")]).map((f) => f.name)).toEqual(["a.wav", "b.wav"]);
});

test("a file already listed, or picked twice, is left out; a different file with the same name is not", () => {
  const listed = [file("a.wav")];
  expect(addFiles(listed, [file("a.wav"), file("b.wav"), file("b.wav")]).map((f) => f.name)).toEqual(["a.wav", "b.wav"]);
  expect(addFiles(listed, [file("a.wav", 2)])).toHaveLength(2);
  expect(addFiles(listed, [file("a.wav", 1, 2)])).toHaveLength(2);
});

test("a left-out file says why: not audio, or the upload rules' own sentence", () => {
  expect(leftOutReason("Only WAV, AIFF, FLAC, MP3, AAC or M4A files can be uploaded.")).toBe(": not an audio file we can play.");
  expect(leftOutReason("That file is 600 MB. The limit is 500 MB.")).toBe(". That file is 600 MB. The limit is 500 MB.");
  expect(leftOutReason("That file is empty.")).toBe(". That file is empty.");
});

test("the list's title check names the first bad title by its track number, counting from `first`", () => {
  expect(badTitleMessage(["Headlights", "Overpass"])).toBeNull();
  expect(badTitleMessage([])).toBeNull();
  expect(badTitleMessage(["Headlights", "", "  "])).toBe("Track 02: the title must be 1–200 characters.");
  expect(badTitleMessage(["   "])).toBe("Track 01: the title must be 1–200 characters."); // spaces only
  expect(badTitleMessage(["x".repeat(200)])).toBeNull();
  expect(badTitleMessage(["ok", "x".repeat(201)])).toBe("Track 02: the title must be 1–200 characters.");
  // Add track numbers the list after the project's tracks.
  expect(badTitleMessage(["Coda", ""], 3)).toBe("Track 05: the title must be 1–200 characters.");
});

// Up to 3 uploads at once (#338).
test("the cap is 3", () => {
  expect(MAX_UPLOADS_AT_ONCE).toBe(3);
});

test("uploads start in queue order until 3 are running", () => {
  expect(startUploads([1, 2, 3, 4, 5], 0)).toEqual({ start: [1, 2, 3], rest: [4, 5] });
  expect(startUploads([4, 5], 2)).toEqual({ start: [4], rest: [5] });
  expect(startUploads([4, 5], 1)).toEqual({ start: [4, 5], rest: [] });
});

test("nothing starts while 3 are running, or with an empty queue", () => {
  expect(startUploads([4, 5], 3)).toEqual({ start: [], rest: [4, 5] });
  expect(startUploads([4, 5], 5)).toEqual({ start: [], rest: [4, 5] });
  expect(startUploads([], 0)).toEqual({ start: [], rest: [] });
});

test("fewer files than the cap all start; a bad count or cap never starts too many", () => {
  expect(startUploads(["a"], 0)).toEqual({ start: ["a"], rest: [] });
  expect(startUploads([1, 2, 3], -1)).toEqual({ start: [1, 2, 3], rest: [] });
  expect(startUploads([1, 2], 0, 0)).toEqual({ start: [], rest: [1, 2] });
  expect(startUploads([1, 2, 3], 0, 1)).toEqual({ start: [1], rest: [2, 3] });
});
