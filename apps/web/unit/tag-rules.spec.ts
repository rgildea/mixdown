// Showing tags and prefilling from them (#253): title precedence (file name < title tag < typed, clearing restores),
// track number order, the tag list, and the project title and artist when files agree or disagree. E2E
// (upload-tags.spec.ts) proves the forms use these; the edge cases are here.
import { expect, test } from "@playwright/test";
import {
  byTrackNumber,
  displayedTitle,
  foundList,
  hasTags,
  projectArtistFromTags,
  projectTitleFromTags,
  tagCountLabel,
  tagList,
  tagValue,
  trackNumberFromTag,
} from "../src/lib/tag-rules";

test("title: the file name by default, without its extension and leading track number", () => {
  expect(displayedTitle("01 Headlights.wav", undefined, null)).toEqual({ title: "Headlights", source: "file" });
});

test("title: a title tag replaces the file name, trimmed", () => {
  expect(displayedTitle("hdl_mix_final.wav", "Headlights", null)).toEqual({ title: "Headlights", source: "tag" });
  expect(displayedTitle("hdl_mix_final.wav", "  Headlights \n", null)).toEqual({ title: "Headlights", source: "tag" });
});

test("title: an empty or spaces-only title tag falls back to the file name", () => {
  expect(displayedTitle("hdl.wav", "", null)).toEqual({ title: "hdl", source: "file" });
  expect(displayedTitle("hdl.wav", "   ", null)).toEqual({ title: "hdl", source: "file" });
});

test("title: typed text replaces both, as typed", () => {
  expect(displayedTitle("hdl.wav", "Headlights", "Headlights (radio)")).toEqual({ title: "Headlights (radio)", source: "typed" });
  expect(displayedTitle("hdl.wav", undefined, " my title ")).toEqual({ title: " my title ", source: "typed" });
});

test("title: typed text stays when another file is picked (the caller passes it again)", () => {
  expect(displayedTitle("other.wav", "Other tag", "Mine").title).toBe("Mine");
});

test("title: clearing (empty or spaces) restores the title tag, else the file name", () => {
  expect(displayedTitle("hdl.wav", "Headlights", "")).toEqual({ title: "Headlights", source: "tag" });
  expect(displayedTitle("hdl.wav", "Headlights", "   ")).toEqual({ title: "Headlights", source: "tag" });
  expect(displayedTitle("02 Overpass.wav", undefined, "")).toEqual({ title: "Overpass", source: "file" });
});

test("title: a tag longer than 200 characters is cut to 200 (as the server allows), counting characters not UTF-16 units", () => {
  const long = "é".repeat(150) + "🎧".repeat(100);
  const t = displayedTitle("x.wav", long, null).title;
  expect(Array.from(t)).toHaveLength(200);
  expect(t.endsWith("🎧")).toBe(true); // no half emoji
});

test("tagValue: trimmed and cut; empty is nothing", () => {
  expect(tagValue(undefined)).toBeNull();
  expect(tagValue("  ")).toBeNull();
  expect(tagValue(" The Lanterns ")).toBe("The Lanterns");
  expect(tagValue("a".repeat(250))).toHaveLength(200);
  expect(tagValue("a".repeat(199) + "  b")).toBe("a".repeat(199)); // cut, then trimmed again
});

test("track number tags: n, 0n, n/total, with spaces; anything else can't order", () => {
  expect(trackNumberFromTag("3")).toBe(3);
  expect(trackNumberFromTag("03")).toBe(3);
  expect(trackNumberFromTag("3/12")).toBe(3);
  expect(trackNumberFromTag(" 3 / 12 ")).toBe(3);
  expect(trackNumberFromTag("3/")).toBe(3);
  for (const bad of [undefined, "", " ", "0", "00/12", "A1", "3 of 12", "-1", "2.5", "1234567", "/12"]) expect(trackNumberFromTag(bad)).toBeNull();
});

const f = (name: string, trackNumber?: string) => ({ name, tags: trackNumber === undefined ? {} : { trackNumber } });

test("order: by track number when every file has one; ties keep file-name order", () => {
  const sorted = byTrackNumber([f("b.wav", "2/4"), f("a.wav", "10"), f("c.wav", "1"), f("d2.wav", "2"), f("d10.wav", "2")]);
  expect(sorted?.map((x) => x.name)).toEqual(["c.wav", "b.wav", "d2.wav", "d10.wav", "a.wav"]);
});

test("order: none when any file lacks a usable track number, or there are no files", () => {
  expect(byTrackNumber([f("a.wav", "1"), f("b.wav")])).toBeNull();
  expect(byTrackNumber([f("a.wav", "1"), f("b.wav", "B")])).toBeNull();
  expect(byTrackNumber([])).toBeNull();
});

test("tag list: only the fields present, in order, values as stored; mono for track, date, ISRC", () => {
  const lines = tagList({ isrc: "gb-xyz-26-00002 ", title: " Overpass", trackNumber: "2/4", genre: "", composer: "   " });
  expect(lines).toEqual([
    { label: "Title", value: " Overpass", mono: false },
    { label: "Track", value: "2/4", mono: true },
    { label: "ISRC", value: "gb-xyz-26-00002 ", mono: true }, // not validated or tidied
  ]);
  expect(tagList({})).toEqual([]);
  expect(hasTags({})).toBe(false);
  expect(hasTags({ genre: "" })).toBe(false);
  expect(hasTags({ genre: "Indie" })).toBe(true);
});

test("tag list: every field's label, artwork last as format and size", () => {
  const lines = tagList({
    copyright: "℗ 2026",
    composer: "J. Marsh",
    isrc: "GBXYZ2600002",
    genre: "Indie",
    date: "2026",
    trackNumber: "2",
    albumArtist: "The Lanterns",
    album: "Night drive",
    artist: "The Lanterns",
    title: "Overpass",
    artwork: { format: "JPEG", width: 3000, height: 3000, bytes: 1 },
  });
  expect(lines.map((l) => l.label)).toEqual(["Title", "Artist", "Album", "Album artist", "Track", "Date", "Genre", "ISRC", "Composer", "Copyright", "Artwork"]);
  expect(lines.at(-1)!.value).toBe("JPEG · 3000 × 3000");
  expect(tagList({ artwork: { format: "image/x-foo", width: null, height: null, bytes: 9 } })).toEqual([{ label: "Artwork", value: "image/x-foo", mono: false }]);
  expect(hasTags({ artwork: { format: "PNG", width: 1, height: 1, bytes: 1 } })).toBe(true);
});

test("tag count label", () => {
  expect(tagCountLabel(1)).toBe("1 tag");
  expect(tagCountLabel(9)).toBe("9 tags");
});

test("project title: the album tag when every file has the same one", () => {
  expect(projectTitleFromTags([{ album: "Night drive" }, { album: " Night drive " }])).toEqual({ kind: "agreed", value: "Night drive", tag: "album" });
});

test("project title: files that disagree, or some without an album tag, leave it empty and list what was found", () => {
  expect(projectTitleFromTags([{ album: "A" }, { album: "B" }, { album: "B" }])).toEqual({
    kind: "disagree",
    found: [
      { value: "B", count: 2 },
      { value: "A", count: 1 },
    ],
  });
  expect(projectTitleFromTags([{ album: "A" }, {}])).toEqual({ kind: "disagree", found: [{ value: "A", count: 1 }] });
  expect(projectTitleFromTags([{ album: "night drive" }, { album: "Night drive" }]).kind).toBe("disagree"); // as stored
});

test("project title: no album tags at all is nothing to say", () => {
  expect(projectTitleFromTags([{ title: "x" }, {}])).toEqual({ kind: "none" });
  expect(projectTitleFromTags([])).toEqual({ kind: "none" });
});

test("project artist: album artist when all agree, else artist when all agree", () => {
  expect(projectArtistFromTags([{ albumArtist: "L", artist: "L feat. A" }, { albumArtist: "L", artist: "L" }])).toEqual({
    kind: "agreed",
    value: "L",
    tag: "album artist",
  });
  expect(projectArtistFromTags([{ albumArtist: "L" }, { artist: "L" }, { artist: "L" }])).toEqual({ kind: "disagree", found: [{ value: "L", count: 3 }] });
  expect(projectArtistFromTags([{ albumArtist: "X", artist: "L" }, { artist: "L" }])).toEqual({ kind: "agreed", value: "L", tag: "artist" });
  expect(projectArtistFromTags([{ artist: "Solo" }])).toEqual({ kind: "agreed", value: "Solo", tag: "artist" });
});

test("project artist: disagreeing files list each file's album artist, else its artist", () => {
  const p = projectArtistFromTags([{ artist: "Low Tide Club" }, { artist: "Low Tide Club feat. Ana" }, { albumArtist: "Low Tide Club", artist: "x" }]);
  expect(p).toEqual({
    kind: "disagree",
    found: [
      { value: "Low Tide Club", count: 2 },
      { value: "Low Tide Club feat. Ana", count: 1 },
    ],
  });
  if (p.kind === "disagree") expect(foundList(p.found)).toBe("Low Tide Club (2), Low Tide Club feat. Ana (1)");
  expect(projectArtistFromTags([{}, { genre: "Indie" }])).toEqual({ kind: "none" });
});
