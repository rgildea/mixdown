// Showing a file's tags and prefilling the upload forms from them (#253, mockup A). Pure rules shared by the New project
// form, Add track and their tests. The tags come from readAudioTags (#327) and are never stored (#335 is that story).
// Tag text is untrusted: the forms render it as text, and every prefilled value is trimmed and cut to the same 200
// characters the server allows, so a tag can't get past the server's own checks (it checks again anyway).
// Unit tests: unit/tag-rules.spec.ts.

import type { AudioTags } from "./audio-tags";
import { TEXT_MAX } from "./project-rules";
import { addFiles, compareFileNames, titleFromFileName, type FileLike } from "./track-file-rules";

/** The characters of `s` (code points, as Postgres counts them), trimmed, cut to TEXT_MAX and trimmed again. */
const fit = (s: string) => Array.from(s.trim()).slice(0, TEXT_MAX).join("").trim();

/** A tag value as a form value: trimmed and cut to 200 characters; nothing if that leaves it empty. */
export function tagValue(v: string | undefined): string | null {
  if (v === undefined) return null;
  return fit(v) || null;
}

/** Where a track's displayed title comes from. */
export type TitleSource = "typed" | "tag" | "file";

/**
 * A track's displayed title (RG, 2026-11-27): the file name (without its extension and leading track number, #328) is
 * the default; a title tag replaces it; text the engineer typed replaces both. Typed text that is empty or only spaces
 * counts as cleared, which brings back the title tag, else the file name. Picking another file never touches typed text:
 * the caller keeps it and passes it in again.
 */
export function displayedTitle(fileName: string, tagTitle: string | undefined, typed: string | null): { title: string; source: TitleSource } {
  if (typed !== null && typed.trim() !== "") return { title: typed, source: "typed" };
  const tag = tagValue(tagTitle);
  if (tag !== null) return { title: tag, source: "tag" };
  return { title: titleFromFileName(fileName), source: "file" };
}

/**
 * A track number tag as a number: "3", "03", "3/12" and " 3 / 12 " give 3. Anything else (empty, "0", "A1", "3 of 12",
 * "-1", "2.5") gives null: the tag is shown as stored, but it can't order the tracks.
 */
export function trackNumberFromTag(v: string | undefined): number | null {
  const m = v === undefined ? null : /^\s*(\d{1,6})\s*(?:\/\s*\d*\s*)?$/.exec(v);
  if (!m) return null;
  const n = Number(m[1]);
  return n > 0 ? n : null;
}

type Tagged = { name: string; tags: AudioTags };

/**
 * The list in track number order (RG, 2026-11-30, PR #333) when every file has a usable track number tag; files with
 * the same number keep file-name order. Null when any file has none: the caller keeps file-name order.
 */
export function byTrackNumber<T extends Tagged>(list: readonly T[]): T[] | null {
  const numbered = list.map((f) => ({ f, n: trackNumberFromTag(f.tags.trackNumber) }));
  if (numbered.length === 0 || numbered.some((x) => x.n === null)) return null;
  return numbered.sort((a, b) => a.n! - b.n! || compareFileNames(a.f.name, b.f.name)).map((x) => x.f);
}

/** Whether a file has any of the tags we read. */
export function hasTags(tags: AudioTags): boolean {
  return tagList(tags).length > 0;
}

/** One line of a file's tag list: its label, its value exactly as stored, and whether it's set in mono. */
export type TagLine = { label: string; value: string; mono: boolean };

const TEXT_FIELDS: { key: Exclude<keyof AudioTags, "artwork">; label: string; mono?: boolean }[] = [
  { key: "title", label: "Title" },
  { key: "artist", label: "Artist" },
  { key: "album", label: "Album" },
  { key: "albumArtist", label: "Album artist" },
  { key: "trackNumber", label: "Track", mono: true },
  { key: "date", label: "Date", mono: true },
  { key: "genre", label: "Genre" },
  { key: "isrc", label: "ISRC", mono: true },
  { key: "composer", label: "Composer" },
  { key: "copyright", label: "Copyright" },
];

/**
 * The file's tag list (mockup 253-a): only the fields it has, in a fixed order, values exactly as stored (an empty or
 * spaces-only value isn't a field it has). Artwork last, as its format and pixel size ("JPEG · 3000 × 3000").
 */
export function tagList(tags: AudioTags): TagLine[] {
  const lines: TagLine[] = [];
  for (const f of TEXT_FIELDS) {
    const v = tags[f.key];
    if (v !== undefined && v.trim() !== "") lines.push({ label: f.label, value: v, mono: f.mono ?? false });
  }
  const art = tags.artwork;
  if (art) {
    const size = art.width !== null && art.height !== null ? ` · ${art.width} × ${art.height}` : "";
    lines.push({ label: "Artwork", value: `${art.format}${size}`, mono: false });
  }
  return lines;
}

/** "1 tag", "9 tags". */
export const tagCountLabel = (n: number) => `${n} ${n === 1 ? "tag" : "tags"}`;

/** What one project field gets from the files' tags. */
export type FieldPrefill =
  /** Every file has the same value: fill the field with it. `tag` names it for the hint ("album artist"). */
  | { kind: "agreed"; value: string; tag: string }
  /** Some files have the tag but they don't all agree (or some lack it): leave the field empty and list what was found. */
  | { kind: "disagree"; found: { value: string; count: number }[] }
  /** No file has the tag. */
  | { kind: "none" };

/** Values found, most common first (then first seen), each with how many files have it. */
function found(values: (string | null)[]): { value: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const v of values) if (v !== null) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count);
}

function agreed(values: (string | null)[]): string | null {
  const first = values[0];
  return first !== null && first !== undefined && values.every((v) => v === first) ? first : null;
}

/**
 * The project title from several files (#253, kickoff rule): their album tag, only when every file has the same one.
 * One file is a single, titled like its track (`displayedTitle`), so this is for two or more.
 */
export function projectTitleFromTags(list: readonly AudioTags[]): FieldPrefill {
  const albums = list.map((t) => tagValue(t.album));
  const value = agreed(albums);
  if (value !== null) return { kind: "agreed", value, tag: "album" };
  const f = found(albums);
  return f.length ? { kind: "disagree", found: f } : { kind: "none" };
}

/**
 * The project artist (#253): the album artist tag when every file has the same one, else the artist tag when every
 * file has the same one. When neither agrees, the values found are each file's album artist, else its artist.
 */
export function projectArtistFromTags(list: readonly AudioTags[]): FieldPrefill {
  const albumArtists = list.map((t) => tagValue(t.albumArtist));
  const a = agreed(albumArtists);
  if (a !== null) return { kind: "agreed", value: a, tag: "album artist" };
  const artists = list.map((t) => tagValue(t.artist));
  const b = agreed(artists);
  if (b !== null) return { kind: "agreed", value: b, tag: "artist" };
  const f = found(list.map((t, i) => albumArtists[i] ?? artists[i]));
  return f.length ? { kind: "disagree", found: f } : { kind: "none" };
}

/** "Low Tide Club (2), Low Tide Club feat. Ana (1)". */
export const foundList = (f: { value: string; count: number }[]) => f.map((x) => `${x.value} (${x.count})`).join(", ");

/** How the New project list is ordered, for its legend: by tags, by file name, or as the engineer arranged it. */
export type ListOrder = "track-number" | "file-name" | "engineer";

/**
 * The New project list after adding files, and its order. Track number order (RG, 2026-11-30) when every file has a
 * usable track number tag, unless the engineer has arranged the listed ones; else the new files go after the listed
 * ones (`addFiles`). An empty list starts over: how an earlier list was arranged doesn't carry over to the next files.
 */
export function addInOrder<T extends Tagged & FileLike>(order: ListOrder, listed: readonly T[], added: readonly T[]): { list: T[]; order: ListOrder } {
  const list = addFiles(listed, added);
  const arranged = order === "engineer" && listed.length > 0;
  const numbered = arranged ? null : byTrackNumber(list);
  if (numbered) return { list: numbered, order: "track-number" };
  // The new ones after the listed ones: no longer one order the legend can name.
  return { list, order: listed.length === 0 ? "file-name" : "engineer" };
}

/**
 * What the New project list says about its order (mockups 253-a, 253-a-mixed, 253-a-notags): the end of its legend
 * ("3 files, ordered by file name"), and the line under it. File-name order is named only when some file has tags.
 */
export function listOrderText(order: ListOrder, list: readonly { tags: AudioTags }[]): { legend: string | null; hint: string | null } {
  const anyTags = list.some((f) => hasTags(f.tags));
  const numbered = list.filter((f) => trackNumberFromTag(f.tags.trackNumber) !== null).length;
  const legend =
    order === "track-number" ? "ordered by their track number tags" : order === "file-name" && anyTags ? "ordered by file name" : null;
  const hint =
    list.length > 1 && !anyTags
      ? "No tags in these files. Titles come from the file names."
      : order === "file-name" && numbered > 0 && numbered < list.length
        ? "Not every file has a track number tag, so they're in file-name order."
        : null;
  return { legend, hint };
}

const TITLE_HINT = "The single or album name your client sees.";
const ARTIST_HINT = "Shown to your client.";

/** A project field's value and the hint under it. */
export type ProjectField = { value: string; hint: string };

/**
 * The New project Title and Artist fields: what was typed (null: nothing typed), else what the files' tags fill in,
 * with a hint saying where a value came from or, when the files disagree, what they say (mockups 253-a, 253-a-mixed).
 * One file is a single: its title is the track's (title tag, else file name). Several: the album tag they share.
 * Artist: the album artist tag they share, else the artist tag. With no tags at all there's nothing to say beyond the
 * usual hint (253-a-notags).
 */
export function projectFields(list: readonly Tagged[], title: string | null, artist: string | null): { title: ProjectField; artist: ProjectField } {
  const n = list.length;
  const tags = list.map((f) => f.tags);
  let t = { value: "", hint: TITLE_HINT };
  if (n === 1) {
    const d = displayedTitle(list[0].name, list[0].tags.title, null);
    t = { value: d.title, hint: `${d.source === "tag" ? "From the file's title tag." : "From the file name."} ${TITLE_HINT}` };
  } else if (n > 1) {
    const p = projectTitleFromTags(tags);
    if (p.kind === "agreed") t = { value: p.value, hint: `From the album tag, the same on all ${n} files.` };
    else if (p.kind === "disagree") t.hint = `${TITLE_HINT} The files don't share an album tag.`;
  }
  let a = { value: "", hint: ARTIST_HINT };
  if (n > 0) {
    const p = projectArtistFromTags(tags);
    if (p.kind === "agreed") a = { value: p.value, hint: `From the ${p.tag} tag${n > 1 ? `, the same on all ${n} files` : ""}. ${ARTIST_HINT}` };
    else if (p.kind === "disagree") a.hint = `${ARTIST_HINT} The files name different artists: ${foundList(p.found)}.`;
  }
  return {
    title: title === null ? t : { value: title, hint: TITLE_HINT },
    artist: artist === null ? a : { value: artist, hint: ARTIST_HINT },
  };
}
