// Showing tags and prefilling from them (#253): title precedence (file name < title tag < typed, clearing restores),
// track number order, the tag list, and the project title and artist when files agree or disagree, with the New
// project list's order, legend and field hints (#443: moved here from E2E). E2E (upload-tags.spec.ts) proves the
// forms use these, once per form; the edge cases are here.
import { expect, test } from "@playwright/test";
import {
  addInOrder,
  byTrackNumber,
  displayedTitle,
  foundList,
  hasTags,
  listOrderText,
  projectFields,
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

// New project list (#253, #328): the order files are put in, its legend and hint, and the project fields' hints.
type Listed = { name: string; size: number; lastModified: number; tags: Record<string, string> };
const file = (name: string, tags: Record<string, string> = {}): Listed => ({ name, size: 1, lastModified: 1, tags });
const names = (r: { list: Listed[] }) => r.list.map((x) => x.name);

test("list order: files with every track number go in that order; otherwise file-name order", () => {
  const numbered = addInOrder("file-name", [], [file("a.wav", { trackNumber: "3" }), file("b.wav", { trackNumber: "1/3" }), file("c.wav", { trackNumber: "2" })]);
  expect(numbered.order).toBe("track-number");
  expect(names(numbered)).toEqual(["b.wav", "c.wav", "a.wav"]);
  const mixed = addInOrder("file-name", [], [file("C_last.wav"), file("A_harbour.wav", { trackNumber: "1" }), file("B_tide.wav")]);
  expect(mixed.order).toBe("file-name");
  expect(names(mixed)).toEqual(["A_harbour.wav", "B_tide.wav", "C_last.wav"]);
});

test("list order: files added to a list go after it unless every file, old and new, has a track number", () => {
  const listed = [file("x.wav", { trackNumber: "2" })];
  const resorted = addInOrder("track-number", listed, [file("y.wav", { trackNumber: "1" })]);
  expect(resorted.order).toBe("track-number");
  expect(names(resorted)).toEqual(["y.wav", "x.wav"]);
  const after = addInOrder("track-number", listed, [file("a.wav")]);
  expect(after.order).toBe("engineer"); // no one order the legend can name
  expect(names(after)).toEqual(["x.wav", "a.wav"]);
  expect(names(addInOrder("file-name", [file("b.wav")], [file("a.wav")]))).toEqual(["b.wav", "a.wav"]);
});

test("list order: once the engineer arranges the list, new files never re-sort it", () => {
  const arranged = [file("y.wav", { trackNumber: "2" }), file("x.wav", { trackNumber: "1" })];
  const r = addInOrder("engineer", arranged, [file("z.wav", { trackNumber: "3" })]);
  expect(r.order).toBe("engineer");
  expect(names(r)).toEqual(["y.wav", "x.wav", "z.wav"]);
});

test("list order: an emptied list starts over, so the next files are put in track number order again", () => {
  // The flaky E2E this replaces (upload-tags.spec.ts, #438): arrange two files, remove both, pick two numbered ones.
  const r = addInOrder("engineer", [], [file("x.wav", { title: "Two", trackNumber: "2" }), file("y.wav", { title: "One", trackNumber: "1" })]);
  expect(r.order).toBe("track-number");
  expect(names(r)).toEqual(["y.wav", "x.wav"]);
  expect(addInOrder("engineer", [], [file("b.wav"), file("a.wav")])).toEqual({ list: [file("a.wav"), file("b.wav")], order: "file-name" });
});

test("list order: a file already listed is left out, and the list keeps its order", () => {
  const listed = [file("b.wav"), file("a.wav")];
  expect(names(addInOrder("engineer", listed, [file("a.wav")]))).toEqual(["b.wav", "a.wav"]);
});

test("list legend and hint: track number order, file-name order only named when some file has tags", () => {
  const n = (t: string) => file("x.wav", { trackNumber: t });
  expect(listOrderText("track-number", [n("1"), n("2")])).toEqual({ legend: "ordered by their track number tags", hint: null });
  expect(listOrderText("file-name", [n("1"), file("b.wav"), file("c.wav")])).toEqual({
    legend: "ordered by file name",
    hint: "Not every file has a track number tag, so they're in file-name order.",
  });
  // Tags, but no track numbers: file-name order is named, nothing to explain.
  expect(listOrderText("file-name", [file("a.wav", { title: "A" }), file("b.wav")])).toEqual({ legend: "ordered by file name", hint: null });
  expect(listOrderText("file-name", [file("a.wav"), file("b.wav")])).toEqual({
    legend: null,
    hint: "No tags in these files. Titles come from the file names.",
  });
  expect(listOrderText("file-name", [file("a.wav")]).hint).toBeNull(); // one file is a single: no list
  expect(listOrderText("engineer", [n("1"), file("b.wav")])).toEqual({ legend: null, hint: null });
  expect(listOrderText("engineer", [file("a.wav"), file("b.wav")]).hint).toBe("No tags in these files. Titles come from the file names.");
});

test("project fields: several files that agree fill title and artist, saying where from", () => {
  const common = { album: "Night drive", albumArtist: "The Lanterns", artist: "The Lanterns" };
  const f = projectFields([file("a.wav", common), file("b.wav", common), file("c.wav", common)], null, null);
  expect(f.title).toEqual({ value: "Night drive", hint: "From the album tag, the same on all 3 files." });
  expect(f.artist).toEqual({ value: "The Lanterns", hint: "From the album artist tag, the same on all 3 files. Shown to your client." });
});

test("project fields: files that disagree leave both empty and list what was found", () => {
  const f = projectFields(
    [
      file("C_last_light.wav"),
      file("A_harbour.wav", { title: "Harbour lights", artist: "Low Tide Club", album: "Harbour", trackNumber: "1" }),
      file("B_tide.wav", { title: "Tide song", artist: "Low Tide Club feat. Ana", album: "Tide" }),
    ],
    null,
    null,
  );
  expect(f.title).toEqual({ value: "", hint: "The single or album name your client sees. The files don't share an album tag." });
  expect(f.artist).toEqual({
    value: "",
    hint: "Shown to your client. The files name different artists: Low Tide Club (1), Low Tide Club feat. Ana (1).",
  });
});

test("project fields: no tags is the usual hint only; nothing for an empty list", () => {
  const f = projectFields([file("01 Headlights.wav"), file("02 Overpass.wav")], null, null);
  expect(f.title).toEqual({ value: "", hint: "The single or album name your client sees." });
  expect(f.artist).toEqual({ value: "", hint: "Shown to your client." });
  expect(projectFields([], null, null)).toEqual(f);
});

test("project fields: one file is a single, titled by its title tag (cut to 200) else its file name", () => {
  const tagged = projectFields([file("gl_master.wav", { title: "Gold leaf", artist: "R. G." })], null, null);
  expect(tagged.title).toEqual({ value: "Gold leaf", hint: "From the file's title tag. The single or album name your client sees." });
  expect(tagged.artist).toEqual({ value: "R. G.", hint: "From the artist tag. Shown to your client." });
  expect(projectFields([file("long.wav", { title: "x".repeat(300) })], null, null).title.value).toBe("x".repeat(200));
  expect(projectFields([file("01 Headlights.wav")], null, null).title).toEqual({
    value: "Headlights",
    hint: "From the file name. The single or album name your client sees.",
  });
});

test("project fields: typed text wins, as typed, with the usual hint", () => {
  const f = projectFields([file("gl_master.wav", { title: "Gold leaf", artist: "R. G." })], "My single", "");
  expect(f.title).toEqual({ value: "My single", hint: "The single or album name your client sees." });
  expect(f.artist).toEqual({ value: "", hint: "Shown to your client." });
});
