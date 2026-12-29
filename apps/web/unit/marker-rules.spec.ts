// Exporting comments as DAW markers (#430).
import { expect, test } from "@playwright/test";
import type { CommentRow } from "../src/lib/comment-rules";
import { repliesByParent } from "../src/lib/comment-rules";
import {
  commentText,
  exportGroups,
  markerNote,
  midiFile,
  parseStart,
  parseTempo,
  reaperCsv,
  toMarkers,
  type Marker,
} from "../src/lib/marker-rules";

const v1 = { id: "v1", version_number: 1, position: 1, name: "" };
const v2 = { id: "v2", version_number: 2, position: 2, name: "vocal up" };

let n = 0;
const comment = (c: Partial<CommentRow>): CommentRow => ({
  id: `c${++n}`,
  parent_id: null,
  at_ms: 1000,
  end_ms: null,
  body: "Note",
  author_name: "R.G.",
  author_is_studio: true,
  author_user_id: null,
  created_at: `2026-12-29T10:00:${String(n % 60).padStart(2, "0")}Z`,
  edited_at: null,
  resolved_at: null,
  resolved_by_name: null,
  deleted_at: null,
  ...c,
});

/** Reads a MIDI file back as a DAW would: its tempo and each marker's time in ms at that tempo. */
function readMidi(file: Uint8Array) {
  const b = Buffer.from(file);
  expect(b.toString("latin1", 0, 4)).toBe("MThd");
  expect([b.readUInt32BE(4), b.readUInt16BE(8), b.readUInt16BE(10)]).toEqual([6, 0, 1]);
  const ppq = b.readUInt16BE(12);
  expect(b.toString("latin1", 14, 18)).toBe("MTrk");
  expect(b.readUInt32BE(18)).toBe(b.length - 22);
  let at = 22;
  const variable = () => {
    let value = 0;
    for (;;) {
      const byte = b[at++];
      value = value * 128 + (byte & 0x7f);
      if (byte < 0x80) return value;
    }
  };
  let tick = 0;
  let perBeat = 0;
  const markers: Marker[] = [];
  for (;;) {
    tick += variable();
    expect(b[at++]).toBe(0xff);
    const type = b[at++];
    const data = b.subarray(at + 1, at + 1 + b[at]); // every length here fits one byte
    at += 1 + data.length;
    if (type === 0x51) perBeat = data.readUIntBE(0, 3);
    else if (type === 0x06) markers.push({ ms: (tick * perBeat) / ppq / 1000, name: data.toString("utf8") });
    else {
      expect([type, data.length, at]).toEqual([0x2f, 0, b.length]);
      return { bpm: 60_000_000 / perBeat, markers };
    }
  }
}

test("each view exports what its list shows", () => {
  const old = comment({ resolved_at: "2026-12-29T11:00:00Z" });
  const open = comment({ at_ms: 500 });
  const here = comment({});
  const by = { v1: [old, open], v2: [here], gone: [comment({})] };
  const ids = (...args: [Parameters<typeof exportGroups>[2], string, boolean]) =>
    exportGroups(by, [v1, v2], ...args).map((g) => [g.version.id, ...g.comments.map((c) => c.id)]);
  expect(ids("version", "v1", true)).toEqual([["v1", open.id, old.id]]);
  expect(ids("version", "v1", false)).toEqual([["v1", open.id]]);
  expect(ids("all", "v1", true)).toEqual([["v2", here.id], ["v1", open.id, old.id]]);
  expect(ids("all", "v1", false)).toEqual([["v2", here.id], ["v1", open.id]]);
  // Open never has resolved comments, whatever Show resolved says.
  expect(ids("open", "v1", true)).toEqual([["v2", here.id], ["v1", open.id]]);
  expect(exportGroups({}, [v1, v2], "all", "v2", true)).toEqual([]);
});

test("markers: time order across versions, a range's end and the version in the name, the start time moves both", () => {
  const groups = [
    { version: v2, comments: [comment({ at_ms: 42_000, end_ms: 58_000, body: "Bass\n is muddy" })] },
    { version: v1, comments: [comment({ at_ms: null }), comment({ at_ms: 3_250, author_name: "J.M." })] },
  ];
  expect(toMarkers(groups, 0, true)).toEqual([
    { ms: 3_250, name: "v1 J.M.: Note" },
    { ms: 42_000, name: "v2 R.G. (to 0:58): Bass is muddy" },
  ]);
  expect(toMarkers(groups, 4_000, false)).toEqual([
    { ms: 7_250, name: "J.M.: Note" },
    { ms: 46_000, name: "R.G. (to 1:02): Bass is muddy" },
  ]);
});

test("a deleted comment gets no marker", () => {
  const deleted = comment({ body: null, deleted_at: "2026-12-29T11:00:00Z" });
  expect(toMarkers([{ version: v1, comments: [deleted] }], 0, false)).toEqual([]);
});

test("tempo: 20 to 300, decimals with a point or a comma", () => {
  expect([" 120 ", "92.5", "92,5", "20", "300"].map(parseTempo)).toEqual([120, 92.5, 92.5, 20, 300]);
  for (const bad of ["", "abc", "0", "19.9", "300.1", "-90", "1e2", "120 bpm", "."]) expect(parseTempo(bad), bad).toBeNull();
});

test("start time: seconds, m:ss or h:mm:ss, under 6 hours", () => {
  expect(["0", "0:00", "4.5", "90", "1:02.5", "1:02,5", "90:00", "1:00:00", "5:59:59.999"].map(parseStart)).toEqual([
    0, 0, 4_500, 90_000, 62_500, 62_500, 5_400_000, 3_600_000, 21_599_999,
  ]);
  for (const bad of ["", "abc", "1:60", "1:60:00", "-1", "1:", ":30", "01:00:00:00", "6:00:00"]) expect(parseStart(bad), bad).toBeNull();
});

test("MIDI: each marker lands within a millisecond of its time at the session's tempo", () => {
  const times = [0, 1, 1_000, 83_456, 83_456, 3_600_000, 30 * 3_600_000 - 1];
  for (const bpm of [20, 92.5, 120, 173.33, 300]) {
    const read = readMidi(midiFile(times.map((ms, i) => ({ ms, name: `m${i}` })), bpm));
    expect(read.bpm).toBeCloseTo(bpm, 2);
    expect(read.markers.map((m) => m.name)).toEqual(times.map((_, i) => `m${i}`));
    read.markers.forEach((m, i) => {
      // The file's own tempo is in whole microseconds a beat: up to 1 part in 400,000 off, which only shows over hours.
      expect(Math.abs(m.ms - times[i]), `${times[i]} ms at ${bpm}`).toBeLessThan(3.2 + times[i] / 400_000);
    });
  }
});

test("MIDI at 120 BPM: within 1 ms", () => {
  const read = readMidi(midiFile([{ ms: 83_456, name: "a" }], 120));
  expect(Math.abs(read.markers[0].ms - 83_456)).toBeLessThan(1);
});

test("MIDI: an empty list is still a whole file", () => {
  expect(readMidi(midiFile([], 120)).markers).toEqual([]);
});

test("MIDI names: phone punctuation and accents become plain, other scripts stay, long notes are cut to 127 bytes", () => {
  const name = (text: string) => readMidi(midiFile([{ ms: 0, name: text }], 120)).markers[0].name;
  expect(name("Zoë: it’s “too” loud – café… é")).toBe(`Zoe: it's "too" loud - cafe... e`);
  expect(name("Юй: 低音が 🔊")).toBe("Юй: 低音が 🔊");
  expect(name("x".repeat(127))).toBe("x".repeat(127));
  expect(name("x".repeat(128))).toBe(`${"x".repeat(124)}...`);
  // Never cut inside a character.
  const cut = name("🔊".repeat(500));
  expect(cut).toBe(`${"🔊".repeat(31)}...`);
});

test("CSV: REAPER's own layout, with quotes doubled and long or non-ASCII notes whole", () => {
  const long = "é".repeat(2000);
  expect(
    reaperCsv([
      { ms: 27_000, name: 'R.G.: snare, "hot"' },
      { ms: 3_750_045, name: long },
    ]),
  ).toBe(`#,Name,Start,End,Length\nM1,"R.G.: snare, ""hot""",0:27.000,,\nM2,"${long}",1:02:30.045,,\n`);
  expect(reaperCsv([])).toBe("#,Name,Start,End,Length\n");
});

test("CSV: a name can't start a spreadsheet formula", () => {
  expect(reaperCsv([{ ms: 0, name: "=HYPERLINK(1): hi" }])).toContain('M1,"HYPERLINK(1): hi",0:00.000,,');
});

test("plain text: versions, times, whole-mix comments, replies and deleted comments", () => {
  const range = comment({ at_ms: 42_000, end_ms: 58_000, body: "Bass is muddy\nand é loud" });
  const deleted = comment({ at_ms: 60_000, body: null, deleted_at: "2026-12-29T11:00:00Z" });
  const replies = repliesByParent([
    comment({ parent_id: range.id, at_ms: null, body: "Fixed", author_name: "J.M." }),
    comment({ parent_id: deleted.id, at_ms: null, body: "Why?" }),
  ]);
  const groups = [
    { version: v2, comments: [comment({ at_ms: null, body: "Love it" }), range] },
    { version: v1, comments: [deleted] },
  ];
  expect(commentText("Headlights", groups, replies, 0)).toBe(
    [
      "Headlights",
      "",
      "v2 · vocal up",
      "Whole mix  R.G.: Love it",
      "0:42–0:58  R.G.: Bass is muddy",
      "    and é loud",
      "    Reply from J.M.: Fixed",
      "",
      "v1",
      "1:00  Comment deleted",
      "    Reply from R.G.: Why?",
      "",
    ].join("\n"),
  );
  expect(commentText("Headlights", groups, replies, 4_000)).toContain(
    "Times in the session: the mix starts at 0:04.\n\nv2 · vocal up\nWhole mix  R.G.: Love it\n0:46–1:02  R.G.",
  );
  const startsAt = (ms: number) => commentText("Headlights", [], new Map(), ms).split("\n")[1];
  expect([4_500, 10_000, 62_050].map(startsAt)).toEqual(
    ["0:04.5", "0:10", "1:02.05"].map((t) => `Times in the session: the mix starts at ${t}.`),
  );
  expect(commentText("Headlights", [], new Map(), 0)).toBe("Headlights\n");
});

test("the dialog's note counts the markers and says what they leave out", () => {
  const timed = comment({});
  const whole = comment({ at_ms: null });
  const reply = (id: string) => comment({ parent_id: id, at_ms: null });
  const note = (comments: CommentRow[], answers: CommentRow[] = []) => markerNote([{ version: v1, comments }], repliesByParent(answers));
  expect(note([timed])).toBe("1 marker.");
  expect(note([timed, whole])).toBe("1 marker. 1 comment without a time is only in the plain text list.");
  expect(note([timed, comment({}), whole], [reply(timed.id), reply(timed.id)])).toBe(
    "2 markers. 2 replies and 1 comment without a time are only in the plain text list.",
  );
  expect(note([whole])).toBe("No comment here has a time to put a marker at. 1 comment without a time is only in the plain text list.");
});
