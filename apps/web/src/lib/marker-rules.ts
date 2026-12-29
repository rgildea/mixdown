// Exporting comments as DAW markers (#430): which comments go in the file, and pure writers for each format. Runs in the
// browser on the comments already on the page.

import { commentGroups, formatCommentTime, type CommentRow, type CommentView, type ViewVersion } from "./comment-rules";

export type ExportFormat = "midi" | "text" | "csv";

/** A version's comments to export, in the list's order. */
export type ExportGroup = { version: ViewVersion & { name: string }; comments: CommentRow[] };

/** A marker on the session's timeline. */
export type Marker = { ms: number; name: string };

/** Ticks per quarter note: about 1 ms per tick at 120 BPM. */
const PPQ = 480;
const MIN_BPM = 20;
const MAX_BPM = 300;
/** With the longest mix (24 h) at the fastest tempo, a marker still fits the 28 bits a MIDI file has for a time. */
const MAX_START_MS = 6 * 3600 * 1000;
/** A MIDI marker's name: some readers take its length as one byte, which holds up to 127. */
const MAX_MIDI_NAME = 127;

/** The comments the list's view shows, by version, newest first. Open's are the unresolved ones, no deleted placeholders. */
export function exportGroups<V extends ViewVersion>(
  byVersion: Readonly<Record<string, readonly CommentRow[]>>,
  versions: readonly V[],
  view: CommentView,
  playerVersionId: string,
  showResolved: boolean,
): { version: V; comments: CommentRow[] }[] {
  if (view === "version") return commentGroups(byVersion, versions.filter((v) => v.id === playerVersionId), showResolved);
  if (view === "all") return commentGroups(byVersion, versions, showResolved);
  return commentGroups(byVersion, versions, false)
    .map((g) => ({ ...g, comments: g.comments.filter((c) => c.deleted_at === null) }))
    .filter((g) => g.comments.length > 0);
}

/**
 * The markers, in time order: one per comment with a time, at its start, named "v2 R.G. (to 0:58): Bass is muddy" (a
 * range's end; the version only with `tagVersion`). `startMs` is where the mix starts in the session. Replies, deleted
 * comments and comments on the whole mix have no place on a timeline.
 */
export function toMarkers(groups: readonly ExportGroup[], startMs: number, tagVersion: boolean): Marker[] {
  return groups
    .flatMap(({ version, comments }) =>
      comments.flatMap((c) => {
        if (c.at_ms === null || c.body === null) return [];
        const tag = tagVersion ? `v${version.version_number} ` : "";
        const end = c.end_ms === null ? "" : ` (to ${formatCommentTime(c.end_ms + startMs, null)})`;
        return [{ ms: c.at_ms + startMs, name: `${tag}${c.author_name}${end}: ${c.body}`.replace(/\s+/g, " ") }];
      }),
    )
    .toSorted((a, b) => a.ms - b.ms);
}

/** The session's tempo as typed ("120", "92.5", "92,5"), or null when it isn't one from 20 to 300. */
export function parseTempo(text: string): number | null {
  const t = text.trim().replace(",", ".");
  const bpm = /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
  return bpm >= MIN_BPM && bpm <= MAX_BPM ? bpm : null;
}

/** A place in the session as typed ("4.5" seconds, "1:02.5", "1:00:00"), in ms, or null when it isn't one under 6 hours. */
export function parseStart(text: string): number | null {
  const m = /^(?:(?:(\d{1,2}):)?(\d{1,3}):)?(\d{1,5}(?:\.\d+)?)$/.exec(text.trim().replace(",", "."));
  if (!m) return null;
  const [h, min, s] = [m[1], m[2], m[3]].map((p) => Number(p ?? 0));
  if ((m[2] !== undefined && s >= 60) || (m[1] !== undefined && min >= 60)) return null;
  const ms = Math.round((h * 3600 + min * 60 + s) * 1000);
  return ms < MAX_START_MS ? ms : null;
}

const utf8 = new TextEncoder();

/**
 * A name for a MIDI file, which has no agreed character set: the punctuation phones type and accents on Latin letters
 * become plain ones, so they read right in any DAW. Other scripts stay, as UTF-8. Cut to `MAX_MIDI_NAME` bytes, with "...".
 */
function midiName(name: string): Uint8Array {
  const plain = name
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .normalize("NFD")
    .replace(/(\p{Script=Latin})\p{M}+/gu, "$1")
    .normalize("NFC");
  const whole = utf8.encode(plain);
  if (whole.length <= MAX_MIDI_NAME) return whole;
  let cut = "";
  let size = 3; // the "..."
  for (const char of plain) {
    size += utf8.encode(char).length;
    if (size > MAX_MIDI_NAME) break;
    cut += char;
  }
  return utf8.encode(`${cut.trimEnd()}...`);
}

/** A MIDI variable-length number: 7 bits a byte, highest first, the top bit set on all but the last. */
function varLength(n: number): number[] {
  const bytes = [n & 0x7f];
  for (let rest = n >>> 7; rest > 0; rest >>>= 7) bytes.unshift((rest & 0x7f) | 0x80);
  return bytes;
}

const bigEndian = (n: number, bytes: number) => Array.from({ length: bytes }, (_, i) => (n >>> (8 * (bytes - 1 - i))) & 0xff);

/** A Standard MIDI File (format 0) with the tempo and one marker event per marker, at its time in a session at `bpm`. */
export function midiFile(markers: readonly Marker[], bpm: number): Uint8Array<ArrayBuffer> {
  const track = [0x00, 0xff, 0x51, 0x03, ...bigEndian(Math.round(60_000_000 / bpm), 3)];
  let last = 0;
  for (const m of markers) {
    const tick = Math.round((m.ms * bpm * PPQ) / 60_000);
    const name = midiName(m.name);
    track.push(...varLength(tick - last), 0xff, 0x06, ...varLength(name.length), ...name);
    last = tick;
  }
  track.push(0x00, 0xff, 0x2f, 0x00);
  const header = [...utf8.encode("MThd"), ...bigEndian(6, 4), ...bigEndian(0, 2), ...bigEndian(1, 2), ...bigEndian(PPQ, 2)];
  return new Uint8Array([...header, ...utf8.encode("MTrk"), ...bigEndian(track.length, 4), ...track]);
}

/** A time as REAPER's Minutes:Seconds ruler writes it: 1:23.456, 1:02:09.000. */
function reaperTime(ms: number): string {
  return `${formatCommentTime(ms, null)}.${String(ms % 1000).padStart(3, "0")}`;
}

/**
 * The CSV REAPER's Region/Marker Manager imports, as it exports it: `M1,name,0:27.000,,`. REAPER reads the times in its
 * ruler's unit, so the ruler has to show minutes and seconds.
 */
export function reaperCsv(markers: readonly Marker[]): string {
  const rows = markers.map((m, i) => {
    // A client types the name it starts with: one a spreadsheet would run as a formula loses its first characters.
    const name = m.name.replace(/^[=+\-@\s]+/, "").replaceAll('"', '""');
    return `M${i + 1},"${name}",${reaperTime(m.ms)},,\n`;
  });
  return `#,Name,Start,End,Length\n${rows.join("")}`;
}

/** The comments as a plain list under each version's heading, with replies and comments on the whole mix. */
export function commentText(
  title: string,
  groups: readonly ExportGroup[],
  replies: ReadonlyMap<string, readonly CommentRow[]>,
  startMs: number,
): string {
  const lines = [title];
  // With its fraction, if any: it's in every time below, which are whole seconds.
  if (startMs > 0) lines.push(`Times in the session: the mix starts at ${reaperTime(startMs).replace(/\.?0+$/, "")}.`);
  const says = (c: CommentRow, indent: string) =>
    c.body === null ? "Comment deleted" : `${c.author_name}: ${c.body.replace(/\r?\n/g, `\n${indent}`)}`;
  for (const { version, comments } of groups) {
    lines.push("", version.name ? `v${version.version_number} · ${version.name}` : `v${version.version_number}`);
    for (const c of comments) {
      const time = c.at_ms === null ? "Whole mix" : formatCommentTime(c.at_ms + startMs, c.end_ms === null ? null : c.end_ms + startMs);
      lines.push(`${time}  ${says(c, "    ")}`);
      for (const r of replies.get(c.id) ?? []) lines.push(`    Reply from ${says(r, "        ")}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

/** What the marker formats leave out, for the dialog: "2 markers. 1 reply and 1 comment without a time are only in the plain text list." */
export function markerNote(groups: readonly ExportGroup[], replies: ReadonlyMap<string, readonly CommentRow[]>): string {
  const comments = groups.flatMap((g) => g.comments);
  const markers = toMarkers(groups, 0, false).length;
  const untimed = comments.filter((c) => c.at_ms === null && c.body !== null).length;
  const answers = comments.reduce((n, c) => n + (replies.get(c.id)?.length ?? 0), 0);
  const left = [
    answers > 0 && `${answers} ${answers === 1 ? "reply" : "replies"}`,
    untimed > 0 && `${untimed} ${untimed === 1 ? "comment" : "comments"} without a time`,
  ].filter((s) => s !== false);
  const made = markers === 0 ? "No comment here has a time to put a marker at." : `${markers} ${markers === 1 ? "marker" : "markers"}.`;
  if (left.length === 0) return made;
  return `${made} ${left.join(" and ")} ${answers + untimed === 1 ? "is" : "are"} only in the plain text list.`;
}
