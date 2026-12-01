// Starting a project from files (#328): one track per file. Pure rules shared by the New project form and its tests.

import { TEXT_MAX } from "./project-rules";

/** The characters of `s` (code points, as Postgres counts them), cut to `max` and trimmed. */
const cut = (s: string, max: number) => Array.from(s).slice(0, max).join("").trim();

/** A number then `-`, `_` or `.` (spaces allowed before it) and then not a digit: "1 - Intro", "12_Outro", "3. Coda". */
const NUMBER_AND_SEPARATOR = /^\d+\s*[-_.](?=\D)/;
/** A zero-padded number then spaces: "01 Headlights", "007 Intro" (not "7 Rings" or "0 Intro"). */
const PADDED_NUMBER = /^0\d+\s+/;

/**
 * A track's title from its file name (#328, RG 2026-11-30): the last extension removed, then a leading track number
 * when it is zero-padded ("01 Headlights") or followed by `-`, `_` or `.` and a non-digit ("1 - Intro", "12_Outro",
 * "3. Coda"). A bare number and a space stays ("7 Rings", "99 Luftballons"), as do "1-800-273-8255" and "3.14", and a
 * name that is only a number keeps it. Trimmed and cut to 200 characters. The version name is unchanged: the file name
 * without its extension (#131).
 */
export function titleFromFileName(name: string): string {
  const base = name.replace(/\.[^.]*$/, "").trim() || name.trim();
  const stripped = base.replace(NUMBER_AND_SEPARATOR, "").replace(PADDED_NUMBER, "").trim();
  return cut(stripped || base, TEXT_MAX);
}

/** File-name order, numbers compared as numbers ("2 Intro" before "10 Outro"), case ignored. */
export function compareFileNames(a: string, b: string): number {
  return a.localeCompare(b, "en", { numeric: true, sensitivity: "base" }) || (a < b ? -1 : a > b ? 1 : 0);
}

type FileLike = { name: string; size: number; lastModified: number };

const sameFile = (a: FileLike, b: FileLike) => a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;

/**
 * The list after adding files: the new ones sorted by file name and put after the ones already listed (which keep the
 * order the engineer gave them). A file already listed, or picked twice, is left out.
 */
export function addFiles<T extends FileLike>(listed: readonly T[], added: readonly T[]): T[] {
  const fresh: T[] = [];
  for (const f of added) if (![...listed, ...fresh].some((g) => sameFile(f, g))) fresh.push(f);
  return [...listed, ...fresh.sort((a, b) => compareFileNames(a.name, b.name))];
}

/** The upload rules' error for a file that isn't one of the accepted formats (`checkUpload`). */
const NOT_AUDIO = /^Only .* files can be uploaded\.$/;

/**
 * Why a dropped or picked file was left out of the list, after its name: ": not an audio file we can play." for the
 * wrong kind of file, else the upload rules' own sentence (". That file is 600 MB. The limit is 500 MB.").
 */
export function leftOutReason(error: string): string {
  return NOT_AUDIO.test(error) ? ": not an audio file we can play." : `. ${error}`;
}

/** A track's state while the new project's files upload, as far as the summary line needs it. */
export type QueueState = "waiting" | "uploading" | "done" | "retry" | "failed";

/**
 * The line under the uploading list (#328 mockup "Creating"): "1 of 4 uploaded, 1 to try again. Keep this tab open
 * until they're done." The last sentence only while files are still waiting or uploading.
 */
export function uploadSummary(states: readonly QueueState[]): string {
  const count = (s: QueueState) => states.filter((x) => x === s).length;
  const parts = [`${count("done")} of ${states.length} uploaded`];
  if (count("retry")) parts.push(`${count("retry")} to try again`);
  if (count("failed")) parts.push(`${count("failed")} couldn't be uploaded`);
  const going = count("waiting") + count("uploading") > 0;
  return `${parts.join(", ")}.${going ? " Keep this tab open until they're done." : ""}`;
}

/** At most this many files upload at once (#338, RG 2026-11-30): easy on memory and CPU (hash, waveform scan, AIFF copy). */
export const MAX_UPLOADS_AT_ONCE = 3;

/**
 * Which waiting uploads start now (#338): the first in the queue, in order, until `running` plus the started ones reach
 * `cap`. Returns them and the queue that's left. Nothing starts when the cap is already reached (or a cap below 1).
 */
export function startUploads<T>(queue: readonly T[], running: number, cap = MAX_UPLOADS_AT_ONCE): { start: T[]; rest: T[] } {
  const free = Math.max(0, Math.floor(cap) - Math.max(0, running));
  return { start: queue.slice(0, free), rest: queue.slice(free) };
}
