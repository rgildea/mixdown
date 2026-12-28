// Matching dropped files to the project's tracks by name (#336), so a whole new round of mixes is one drop. Pure rules,
// so every case has a unit test (unit/match-rules.spec.ts). Exact names only (RG, 2026-12-24): a wrong pairing costs
// more than picking a track by hand, so there are no near matches and nothing breaks a tie.

import { titleFromFileName } from "./track-file-rules";

const MONTH = "(?:0[1-9]|1[0-2])";
const DAY = "(?:0[1-9]|[12]\\d|3[01])";
/** What engineers put after a title to tell mixes apart: "v2", "ver 1.3", "mix 3", "mix B", "final", "master", a date. */
const ENDING = [
  "v(?:er(?:sion)?)?[ .]?\\d+(?:\\.\\d+)*",
  "mix[ .-]?\\d+", // never a bare "mix": "Headlights Radio Mix" is a title
  "mix[ .-][a-z]", // "Mix B" (RG, 2026-12-28)
  "(?:final|master(?:ed)?)(?:[ .-]?mix)?(?:[ .-]?\\d+)?",
  `20\\d{2}[-. ]?${MONTH}[-. ]?${DAY}`, // 2026-12-28, 20261228
  `\\d{2}${MONTH}${DAY}`, // 261228
  "\\d{1,2}[-.]\\d{1,2}[-.](?:20)?\\d{2}", // 28.12.26, 12-28-2026
].join("|");
const SEPARATOR = "[ .,-]+";
/** A title, then one ending after a separator, or brackets holding only endings: "x - final", "x (final mix 3)". */
const TITLE_AND_ENDING = new RegExp(`^(.+?)(?:${SEPARATOR}(?:${ENDING})|${SEPARATOR}?[([](?:${ENDING})(?:${SEPARATOR}(?:${ENDING}))*[)\\]])$`);

/**
 * What two titles are compared by: case, spacing (an underscore is a space in a file name) and mix endings ignored, so
 * "Paper_Moon v2 FINAL" and "Paper moon" are the same. A title that is only an ending ("Final") keeps it.
 */
export function matchKey(title: string): string {
  // NFKC: a Mac's file names hold accents as separate characters.
  let s = title.normalize("NFKC").toLowerCase().replace(/[\s_]+/g, " ").trim();
  for (let m = TITLE_AND_ENDING.exec(s); m; m = TITLE_AND_ENDING.exec(s)) s = m[1];
  return s.replaceAll(" ", "");
}

/** The tracks a file matches: none, the one it's a new version of, or several (then nobody guesses). */
export type Match = { kind: "none" } | { kind: "one"; trackId: string } | { kind: "several"; count: number };

/** A dropped file: the title it would get as a new track (its title tag, else its file name), and its file name. */
export type MatchFile = { title: string; name: string };
/** A track: its title now, and the file name of its latest version (null: it has none). */
export type MatchTrack = { id: string; title: string; latestFile: string | null };

/**
 * Each file's match among the project's tracks, in the order given: a track whose title or latest file name is the
 * file's title or file name (RG, 2026-12-28). A file whose two names point at different tracks matches both.
 */
export function matchTracks(files: readonly MatchFile[], tracks: readonly MatchTrack[]): Match[] {
  const fromFile = (name: string) => matchKey(titleFromFileName(name));
  const keyed = tracks.map((t) => ({ id: t.id, keys: [matchKey(t.title), ...(t.latestFile === null ? [] : [fromFile(t.latestFile)])] }));
  return files.map((f) => {
    const keys = [matchKey(f.title), fromFile(f.name)];
    const same = keyed.filter((t) => t.keys.some((k) => keys.includes(k)));
    if (same.length === 0) return { kind: "none" };
    return same.length === 1 ? { kind: "one", trackId: same[0].id } : { kind: "several", count: same.length };
  });
}

/** What the first question says about the files: "3 of 4 files match a track in this project." */
export function matchedLine(matches: readonly Match[]): string {
  const n = matches.length;
  const matched = matches.filter((m) => m.kind !== "none").length;
  if (n === 1) return "This file matches a track in this project.";
  if (matched === n) return `All ${n} files match a track in this project.`;
  return `${matched} of ${n} files ${matched === 1 ? "matches" : "match"} a track in this project.`;
}

/** A track as a file's target reads: "v3 of Headlights", with its number when another track has the same title. */
export function targetLabel(track: { title: string; number: string; next: number }, titles: readonly string[]): string {
  const twin = titles.filter((t) => t === track.title).length > 1;
  return `v${track.next} of ${track.title}${twin ? ` (track ${track.number})` : ""}`;
}

/** Why a file can't go to the track picked for it yet, or null: another file goes there too, or one is still uploading. */
export function targetProblem({ title, files, busy }: { title: string; files: number; busy: boolean }): string | null {
  if (files > 1) return `${files} files are set to ${title}, and it takes one. Change the others.`;
  return busy ? `${title} is still uploading another file. Wait until it's done, or pick something else.` : null;
}
