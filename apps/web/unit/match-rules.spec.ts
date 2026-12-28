// Matching dropped files to tracks by name (#336). E2E (drop-round.spec.ts) drops a mixed round; these cover the rule.
import { expect, test } from "@playwright/test";
import { matchedLine, matchKey, matchTracks, targetLabel, targetProblem } from "../src/lib/match-rules";
import { titleFromFileName } from "../src/lib/track-file-rules";

const same = (a: string, b: string) => matchKey(a) === matchKey(b);

test("case, spacing and underscores don't matter", () => {
  for (const t of ["paper moon", "PAPER MOON", " Paper  moon ", "Paper_Moon", "PaperMoon"]) expect(same(t, "Paper moon"), t).toBe(true);
});

test("an accent typed as one character or two is the same", () => {
  expect(same("Cafe\u0301", "Caf\u00e9")).toBe(true);
  expect(same("Cafe", "Café")).toBe(false);
});

test("mix endings are ignored, one or several, bare or in brackets", () => {
  const endings = [
    "v2", "V12", "v1.3", "v 2", "ver 2", "version 3", "mix 3", "mix3", "mix B", "Mix-b", "2026-12-28 Mix B", "(mix B)", "final", "FINAL 2", "master", "mastered", "master 2",
    "2026-12-28", "2026_12_28", "20261228", "261228", "28.12.26", "12-28-2026", "- final", "final mix", "final_mix_v2", "final mix 3", "v2 final master 2026-12-28",
    "(final)", "[v2]", "(final mix 3)", "(mix 3) v2",
  ];
  for (const e of endings) {
    expect(same(`Headlights ${e}`, "Headlights"), e).toBe(true);
    expect(same(`Headlights_${e}`, "Headlights"), `_${e}`).toBe(true);
  }
  expect(same("Headlights 2026-12-28 Mix B", "Headlights 2026-12-20 Mix A")).toBe(true);
  expect(same("Headlights mix 2", "Headlights (final)")).toBe(true); // on the track's title too
});

test("words that only look like endings stay", () => {
  for (const t of ["Headlights mix", "Headlights Radio Mix", "Headlights remix", "Headlights remix B", "Headlights mixb", "Headlights mix by", "Headlights Club Mix B", "Headlights (Radio mix)", "Headlights (live)", "Headlights 2", "Headlights 1999", "Headlights part 2", "Headlightsv2", "Headlights 269999"])
    expect(same(t, "Headlights"), t).toBe(false);
  expect(same("Headlights Radio Mix", "Headlights Radio")).toBe(false);
  expect(same("Headlights Radio Mix v2", "Headlights radio mix")).toBe(true);
});

test("a title that is only an ending keeps it", () => {
  for (const t of ["Final", "Master", "Mix 3", "v2", "(final)"]) expect(matchKey(t), t).toBe(t.toLowerCase().replace(" ", ""));
  expect(same("Final v2", "Final")).toBe(true);
  expect(same("Final", "Master")).toBe(false);
});

test("no near matches", () => {
  expect(same("Headlight", "Headlights")).toBe(false);
  expect(same("The Headlights", "Headlights")).toBe(false);
  expect(same("Paper-moon", "Paper moon")).toBe(false);
});

test("file names match once their track number and extension are gone", () => {
  for (const f of ["01 Headlights v3.wav", "1 - Headlights_final.aiff", "Headlights (mix 4).flac", "headlights.v2.wav"])
    expect(same(titleFromFileName(f), "Headlights"), f).toBe(true);
});

const track = (id: string, title: string, latestFile: string | null = null) => ({ id, title, latestFile });
/** A file with this title tag, or none: then its title comes from its name. */
const file = (name: string, tag?: string) => ({ name, title: tag ?? titleFromFileName(name) });

test("each file matches no track, one, or several", () => {
  const tracks = [track("a", "Headlights"), track("b", "Overpass"), track("c", "Overpass (final)")];
  expect(matchTracks([file("headlights v2.wav"), file("Overpass mix 2.wav"), file("Outro.wav"), file("Headlights.wav")], tracks)).toEqual([
    { kind: "one", trackId: "a" },
    { kind: "several", count: 2 },
    { kind: "none" },
    { kind: "one", trackId: "a" },
  ]);
  expect(matchTracks([file("Outro.wav")], [])).toEqual([{ kind: "none" }]);
});

test("a file's title tag or file name matches a track's title or latest file name", () => {
  const tracks = [track("a", "Headlights", "J.M. - HL rough 2026-12-20 Mix A.wav"), track("b", "Overpass", "Overpass.wav")];
  const a = { kind: "one", trackId: "a" };
  expect(matchTracks([file("bounce.wav", "Headlights v2")], tracks), "tag, title").toEqual([a]);
  expect(matchTracks([file("Headlights v2.wav", "Untitled")], tracks), "file name, title, past a useless tag").toEqual([a]);
  expect(matchTracks([file("J.M.- HL rough 2026-12-28 Mix B.wav", "Untitled")], tracks), "file name, latest file name").toEqual([a]);
  expect(matchTracks([file("bounce.wav", "J.M. - HL rough")], tracks), "tag, latest file name").toEqual([a]);
  expect(matchTracks([file("Headlights v2.wav", "Headlights")], [track("a", "Headlights", "Headlights.wav")]), "all four, still one track").toEqual([a]);
});

test("a file whose title tag and file name point at different tracks matches both", () => {
  const tracks = [track("a", "Headlights"), track("b", "Overpass")];
  expect(matchTracks([file("Overpass v2.wav", "Headlights")], tracks)).toEqual([{ kind: "several", count: 2 }]);
  expect(matchTracks([file("Overpass v2.wav")], [track("a", "Headlights", "Overpass.wav"), track("b", "Overpass")])).toEqual([{ kind: "several", count: 2 }]);
});

test("the question counts the files that match", () => {
  const one = { kind: "one", trackId: "a" } as const;
  const none = { kind: "none" } as const;
  expect(matchedLine([one])).toBe("This file matches a track in this project.");
  expect(matchedLine([one, { kind: "several", count: 2 }])).toBe("All 2 files match a track in this project.");
  expect(matchedLine([one, one, none])).toBe("2 of 3 files match a track in this project.");
  expect(matchedLine([one, none])).toBe("1 of 2 files matches a track in this project.");
});

test("a target names its version, and its number only when two tracks share a title", () => {
  const t = { title: "Headlights", number: "02", next: 3 };
  expect(targetLabel(t, ["Overpass", "Headlights"])).toBe("v3 of Headlights");
  expect(targetLabel(t, ["Headlights", "Headlights"])).toBe("v3 of Headlights (track 02)");
});

test("two files for one track, or a track still uploading, are a problem", () => {
  expect(targetProblem({ title: "Headlights", files: 1, busy: false })).toBeNull();
  expect(targetProblem({ title: "Headlights", files: 2, busy: false })).toBe("2 files are set to Headlights, and it takes one. Change the others.");
  expect(targetProblem({ title: "Headlights", files: 1, busy: true })).toContain("still uploading");
});
