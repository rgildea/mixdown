// The database's CHECK constraints against the TypeScript rules that word them first (#780). Each limit is written
// twice, once in a migration and once in `src/lib/*-rules.ts` ("the database enforces the same bounds"), and nothing
// else ties the two: pgTAP tests the SQL and the unit tests the TypeScript, so changing one side alone kept both green.
// Here every bound is probed at its ends against the local stack's real constraints, with the values imported from the
// rules modules: change one side and this fails until the other agrees. Needs the stack (`npm run db:start`).
//
// Not covered: what counts as whitespace, except for version and studio names. The other trimmed columns (comments,
// project and track titles, the profile name, the link's client message, the review tables) get length probes only,
// and their CHECKs don't trim what JavaScript's trim() does: plain btrim() strips only U+0020, the client message
// strips space, tab, CR and LF, and the review tables use private.trim_ws (`\s`, locale-dependent). A whitespace
// probe on them would fail today. One rule for all of them, then probes here: #797.
import { expect, test } from "@playwright/test";
import { MAX_BODY, MAX_NAME, MIN_RANGE_MS } from "../src/lib/comment-rules";
import { checkDeliveryFile, MAX_DELIVERY_FILE_BYTES } from "../src/lib/delivery-file-rules";
import { BIT_RATE_MAX, BIT_RATE_MIN, CHANNELS_MAX, SAMPLE_RATE_MAX, SAMPLE_RATE_MIN } from "../src/lib/file-info-rules";
import { CLIENT_MESSAGE_MAX } from "../src/lib/link-rules";
import {
  DR_MAX,
  DR_MIN,
  LOUDNESS_MAX,
  LOUDNESS_MIN,
  LRA_MAX,
  PEAK_DBFS_MAX,
  PEAK_DBFS_MIN,
  TRUE_PEAK_MAX,
  TRUE_PEAK_MIN,
} from "../src/lib/loudness-rules";
import { checkStudioName, MAX_STUDIO_NAME } from "../src/lib/profile-rules";
import { TEXT_MAX } from "../src/lib/project-rules";
import { NAME_MAX, NOTE_MAX } from "../src/lib/review-rules";
import { checkUpload, MAX_COPY_BYTES, MAX_UPLOAD_BYTES, UPLOAD_EXTS } from "../src/lib/upload-rules";
import { checkVersionEmail, VERSION_EMAIL_MAX } from "../src/lib/version-email-rules";
import { VERSION_NAME_MAX, versionNameError } from "../src/lib/version-rules";
import { MAX_DURATION_MS, MAX_PEAKS } from "../src/lib/waveform-rules";
import { asciiJson, mismatches, numberRange, textLength, type Probe } from "./probes";

/** Probes whose expected answer is what a TypeScript check says about each value. */
const agree = (table: string, column: string, values: readonly string[], rule: string, ok: (v: string) => boolean): Probe[] =>
  values.map((v) => ({ table, row: { [column]: v }, passes: ok(v), why: `${column} ${asciiJson(v)} (${rule})` }));

/** Every UTF-16 code unit JavaScript's trim() removes: the set the name CHECKs list by hand. */
const TRIMMED = Array.from({ length: 0x10000 }, (_, c) => String.fromCharCode(c)).filter((ch) => ch.trim() === "");
/** Space-like characters trim() keeps (next line, the Mongolian vowel separator, zero-width space and joiners, word joiner). */
const KEPT = ["\u0085", "\u180e", "\u200b", "\u200c", "\u200d", "\u2060"];
const edges = (chars: readonly string[]) => chars.flatMap((ch) => [`${ch}x`, `x${ch}`, `x${ch}x`]);

test("comments: body, author name and times", () => {
  expect(
    mismatches([
      ...textLength("public.comments", "body", MAX_BODY, "comment-rules MAX_BODY"),
      ...textLength("public.comments", "author_name", MAX_NAME, "comment-rules MAX_NAME"),
      ...numberRange("public.comments", "at_ms", 0, MAX_DURATION_MS, "waveform-rules MAX_DURATION_MS"),
      ...[
        { at: 0, end: MIN_RANGE_MS, passes: true },
        { at: 0, end: MIN_RANGE_MS - 1, passes: false },
        { at: 0, end: MAX_DURATION_MS, passes: true },
        { at: 0, end: MAX_DURATION_MS + 1, passes: false },
      ].map(({ at, end, passes }) => ({
        table: "public.comments",
        row: { at_ms: at, end_ms: end },
        passes,
        why: `a range ${at}..${end} ms (comment-rules MIN_RANGE_MS, waveform-rules MAX_DURATION_MS)`,
      })),
    ]),
  ).toEqual([]);
});

test("names and titles: profiles, studios, projects, tracks, versions", () => {
  expect(
    mismatches([
      ...textLength("public.profiles", "display_name", MAX_NAME, "comment-rules MAX_NAME, via profile-rules"),
      ...textLength("public.workspaces", "name", MAX_STUDIO_NAME, "profile-rules MAX_STUDIO_NAME"),
      ...textLength("public.projects", "title", TEXT_MAX, "project-rules TEXT_MAX"),
      ...textLength("public.projects", "artist", TEXT_MAX, "project-rules TEXT_MAX", 0),
      ...textLength("public.project_studio_notes", "client_name", TEXT_MAX, "project-rules TEXT_MAX", 0),
      ...textLength("public.tracks", "title", TEXT_MAX, "project-rules TEXT_MAX"),
      ...textLength("public.versions", "name", VERSION_NAME_MAX, "version-rules VERSION_NAME_MAX"),
    ]),
  ).toEqual([]);
});

test("version and studio names trim exactly what JavaScript's trim() does", () => {
  // Only these two CHECKs list trim()'s set; the other trimmed columns don't yet (#797, see the top of the file).
  const samples = [...edges(TRIMMED), ...edges(KEPT)];
  // What the app would save unchanged: the database stores names already trimmed and refuses any other.
  const versionOk = (v: string) => versionNameError(v) === null && v.trim() === v;
  const studioOk = (v: string) => {
    const r = checkStudioName(v);
    return "name" in r && r.name === v;
  };
  expect(
    mismatches([
      ...agree("public.versions", "name", samples, "version-rules versionNameError, trim()", versionOk),
      ...agree("public.workspaces", "name", samples, "profile-rules checkStudioName, trim()", studioOk),
    ]),
  ).toEqual([]);
});

test("versions: duration, waveform and audio stats", () => {
  const peaks = (n: number) => Array.from({ length: n }, () => 0.5);
  const loudness = (v: number, passes: boolean): Probe => ({
    table: "public.versions",
    row: { peaks: [0.5], loudness: [v] },
    passes,
    why: `a waveform slice at ${v} LUFS (loudness-rules LOUDNESS_MIN, LOUDNESS_MAX)`,
  });
  expect(
    mismatches([
      ...numberRange("public.versions", "duration_ms", 1, MAX_DURATION_MS, "waveform-rules MAX_DURATION_MS"),
      ...[1, MAX_PEAKS].map((n) => ({
        table: "public.versions",
        row: { peaks: peaks(n) },
        passes: true,
        why: `${n} peaks (waveform-rules MAX_PEAKS)`,
      })),
      ...[0, MAX_PEAKS + 1].map((n) => ({
        table: "public.versions",
        row: { peaks: peaks(n) },
        passes: false,
        why: `${n} peaks (waveform-rules MAX_PEAKS)`,
      })),
      loudness(LOUDNESS_MIN, true),
      loudness(LOUDNESS_MAX, true),
      loudness(LOUDNESS_MIN - 0.1, false),
      loudness(LOUDNESS_MAX + 0.1, false),
      ...numberRange("public.versions", "integrated_lufs", LOUDNESS_MIN, LOUDNESS_MAX, "loudness-rules LOUDNESS_*", 0.1),
      ...numberRange("public.versions", "short_term_max_lufs", LOUDNESS_MIN, LOUDNESS_MAX, "loudness-rules LOUDNESS_*", 0.1),
      ...numberRange("public.versions", "sample_peak_dbfs", PEAK_DBFS_MIN, PEAK_DBFS_MAX, "loudness-rules PEAK_DBFS_*", 0.1),
      ...numberRange("public.versions", "true_peak_dbtp", TRUE_PEAK_MIN, TRUE_PEAK_MAX, "loudness-rules TRUE_PEAK_*", 0.1),
      ...numberRange("public.versions", "loudness_range_lu", 0, LRA_MAX, "waveform-rules 0, loudness-rules LRA_MAX", 0.1),
      ...numberRange("public.versions", "dr", DR_MIN, DR_MAX, "loudness-rules DR_*"),
      ...numberRange("public.versions", "sample_rate", SAMPLE_RATE_MIN, SAMPLE_RATE_MAX, "file-info-rules SAMPLE_RATE_*"),
      ...numberRange("public.versions", "channels", 1, CHANNELS_MAX, "file-info-rules CHANNELS_MAX"),
      ...numberRange("public.versions", "bit_rate_kbps", BIT_RATE_MIN, BIT_RATE_MAX, "file-info-rules BIT_RATE_*"),
      ...numberRange("public.versions", "size_bytes", 1, MAX_UPLOAD_BYTES, "upload-rules MAX_UPLOAD_BYTES"),
      ...numberRange("public.versions", "playback_size_bytes", 1, MAX_COPY_BYTES, "upload-rules MAX_COPY_BYTES"),
    ]),
  ).toEqual([]);
});

test("versions: every type an upload is signed with is allowed", () => {
  const types = UPLOAD_EXTS.map((ext) => {
    const r = checkUpload({ name: `mix.${ext}`, size: 1 });
    if (!r.ok) throw new Error(`upload-rules refuses its own extension ${ext}`);
    return r.contentType;
  });
  expect(
    mismatches(
      [...new Set(types)].map((t) => ({
        table: "public.versions",
        row: { mime_type: t },
        passes: true,
        why: `mime_type ${t} (upload-rules checkUpload)`,
      })),
    ),
  ).toEqual([]);
});

test("reviews: note and names", () => {
  expect(
    mismatches([
      ...textLength("public.review_submissions", "note", NOTE_MAX, "review-rules NOTE_MAX"),
      ...textLength("public.review_submissions", "display_name", NAME_MAX, "review-rules NAME_MAX"),
      ...textLength("public.review_actions", "display_name", NAME_MAX, "review-rules NAME_MAX"),
    ]),
  ).toEqual([]);
});

test("links: the client message and the new-version email address", () => {
  const address = (length: number) => `${"x".repeat(length - "@example.com".length)}@example.com`;
  const emails = [
    "name@example.com",
    "a@b.example",
    "first.last+tag@sub.mail.example",
    address(VERSION_EMAIL_MAX),
    address(VERSION_EMAIL_MAX + 1),
    "no-at-sign.example.com",
    "two@@example.com",
    "a@b@example.com",
    "a@nodot",
    "a@trailing.",
    "with space@example.com",
    "tab\there@example.com",
    "<angle@example.com>",
    "comma,@example.com",
    "semi;colon@example.com",
    '"quoted"@example.com',
    "paren(s)@example.com",
  ];
  // What the app would save unchanged (it trims first, and the database refuses untrimmed addresses).
  const emailOk = (v: string) => {
    const r = checkVersionEmail(v);
    return r.ok && r.value === v;
  };
  expect(
    mismatches([
      ...textLength("public.share_links", "client_message", CLIENT_MESSAGE_MAX, "link-rules CLIENT_MESSAGE_MAX"),
      ...agree("public.project_access", "notify_email", emails, "version-email-rules checkVersionEmail", emailOk),
    ]),
  ).toEqual([]);
});

test("delivery files: name and size", () => {
  const names = [
    "mix.zip",
    "Stems (final) v2.zip",
    "x".repeat(255),
    "x".repeat(256),
    "",
    "a/b.zip",
    "a\\b.zip",
    "tab\tname.zip",
    "bell\u0007.zip",
    "unit\u001f.zip",
    "del\u007f.zip",
    "\u00fcber.zip",
  ];
  const sizes = [1, MAX_DELIVERY_FILE_BYTES, MAX_DELIVERY_FILE_BYTES + 1, 0];
  expect(
    mismatches([
      ...agree("public.delivery_files", "file_name", names, "delivery-file-rules checkDeliveryFile", (name) =>
        checkDeliveryFile({ name, size: 1 }).ok,
      ),
      ...sizes.map((size) => ({
        table: "public.delivery_files",
        row: { size_bytes: size },
        passes: checkDeliveryFile({ name: "mix.zip", size }).ok,
        why: `size_bytes ${size} (delivery-file-rules MAX_DELIVERY_FILE_BYTES)`,
      })),
    ]),
  ).toEqual([]);
});
