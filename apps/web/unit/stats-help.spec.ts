// The stats help page's words (#492): every Stats panel row has an entry with the panel's own label, anchors are
// unique, and the text conventions (`figure`, [Over 0]) split as the page renders them.
import { expect, test } from "@playwright/test";
import { masteringStats } from "../src/lib/loudness-rules";
import { fileInfoRows } from "../src/lib/file-info-rules";
import { helpTextParts, STATS_HELP, STATS_HELP_IDS, statsHelpHref } from "../src/lib/stats-help";

const entries = new Map(STATS_HELP.flatMap((g) => g.entries).map((e) => [e.id, e]));

/** Every row the panel can show: all the mastering figures, and the FILE group of a lossless and a lossy file. */
function panelRows() {
  const stats = masteringStats({
    integrated_lufs: -9.4,
    sample_peak_dbfs: -1.1,
    true_peak_dbtp: -0.6,
    short_term_max_lufs: -7.2,
    loudness_range_lu: 4.8,
    dr: 8,
    duration_ms: 252_000,
  })!;
  const lossless = fileInfoRows({ mime_type: "audio/wav", sample_rate: 48000, channels: 2, source_sample_format: "int", source_bits: 24, bit_rate_kbps: null })!;
  const lossy = fileInfoRows({ mime_type: "audio/mpeg", sample_rate: 44100, channels: 2, source_sample_format: null, source_bits: null, bit_rate_kbps: 320 })!;
  return [...lossless, ...lossy, ...stats.groups.flatMap((g) => g.rows)];
}

test("every Stats panel row has a help entry with the panel's label and measure", () => {
  const rows = panelRows();
  expect(rows.length).toBeGreaterThanOrEqual(13);
  for (const r of rows) {
    const e = entries.get(r.key);
    expect(e, `entry for ${r.key}`).toBeDefined();
    expect(e!.label).toBe(r.label);
    expect(e!.measure ?? null).toBe(("measure" in r ? r.measure : null) ?? null);
  }
});

test("the states with no figure and the Over 0 flag have entries", () => {
  for (const id of ["too-short", "silent", "not-measured", "loudness-not-measured", "over-0"]) expect(entries.has(id), id).toBe(true);
  expect(entries.get("over-0")!.flag).toBe(true);
});

test("anchors are unique and don't collide with the group headings", () => {
  expect(new Set(STATS_HELP_IDS).size).toBe(STATS_HELP_IDS.length);
  const headingIds = STATS_HELP.flatMap((g) => [g.id, `${g.id}-h`]);
  const entryIds = STATS_HELP_IDS.flatMap((id) => [id, `${id}-h`]);
  expect(entryIds.filter((id) => headingIds.includes(id))).toEqual([]);
  for (const id of STATS_HELP_IDS) expect(id).toMatch(/^[a-z0-9-]+$/);
});

test("statsHelpHref links a row by its key", () => {
  expect(statsHelpHref("true-peak")).toBe("/help/stats#true-peak");
});

test("helpTextParts splits figures and the Over 0 flag", () => {
  expect(helpTextParts("plain")).toEqual([{ kind: "text", text: "plain" }]);
  expect(helpTextParts("Above `0.0 dBTP` the panel shows [Over 0].")).toEqual([
    { kind: "text", text: "Above " },
    { kind: "figure", text: "0.0 dBTP" },
    { kind: "text", text: " the panel shows " },
    { kind: "flag", text: "Over 0" },
    { kind: "text", text: "." },
  ]);
  expect(helpTextParts("`DR4`–`DR7`")).toEqual([
    { kind: "figure", text: "DR4" },
    { kind: "text", text: "–" },
    { kind: "figure", text: "DR7" },
  ]);
  // A lone backtick is plain text, not an empty figure.
  expect(helpTextParts("a ` b")).toEqual([{ kind: "text", text: "a ` b" }]);
  expect(helpTextParts("")).toEqual([]);
});

test("every help text has balanced figure marks", () => {
  for (const e of entries.values()) {
    for (const t of [e.gist, ...e.rows.map(([, text]) => text)]) expect((t.match(/`/g) ?? []).length % 2, `${e.id}: ${t}`).toBe(0);
  }
});
