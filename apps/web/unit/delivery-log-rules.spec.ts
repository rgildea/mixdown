// The studio's delivery log (#360).
import { expect, test } from "@playwright/test";
import {
  clientDownloads,
  deliveredDetail,
  deliveryEnd,
  downloaderName,
  downloadsBefore,
  downloadsByFile,
  downloadsSummary,
  downloadsWord,
  earlierDeliveries,
  logEntries,
  takenNote,
  zipEntryWords,
  memberWord,
  newestFirst,
  timesNote,
  UNNAMED,
  type LoggedDownload,
} from "../src/lib/delivery-log-rules";

const dl = (item_id: string, at: string, user_id: string | null, display_name: string | null = "J.M."): LoggedDownload => ({
  item_id,
  delivery_id: "d1",
  user_id,
  display_name,
  downloaded_at: `2026-12-07T${at}:00Z`,
});

test("a download's name is what the guest typed, or says someone took it", () => {
  expect(downloaderName("  J.M. ")).toBe("J.M.");
  expect(downloaderName("")).toBe(UNNAMED);
  expect(downloaderName("   ")).toBe(UNNAMED);
  expect(downloaderName(null)).toBe(UNNAMED);
});

test("the studio's own downloads don't count; a deleted user's do", () => {
  const rows = [dl("a", "10:00", "member"), dl("a", "10:01", "guest"), dl("a", "10:02", null)];
  expect(clientDownloads(rows, ["member"]).map((r) => r.user_id)).toEqual(["guest", null]);
  expect(clientDownloads(rows, [])).toHaveLength(3);
});

test("newest first, ties by item", () => {
  const rows = [dl("b", "10:00", "u"), dl("a", "11:00", "u"), dl("a", "10:00", "u")];
  expect(newestFirst(rows).map((r) => `${r.item_id}${r.downloaded_at.slice(11, 13)}`)).toEqual(["a11", "a10", "b10"]);
});

test("one line per file in delivery order: people once each, latest time, count", () => {
  const items = [
    { id: "b", position: 2 },
    { id: "a", position: 1 },
    { id: "c", position: 3 },
  ];
  const rows = [
    dl("a", "10:00", "jm", "J.M."),
    dl("a", "10:05", "jm", "Jay"), // same person renamed: one name, the latest
    dl("b", "11:00", "kl", "K.L."),
    dl("b", "10:30", "jm", "J.M."),
    dl("b", "12:00", null, "Old"), // a deleted user: named by the copied name
    dl("b", "12:01", null, "Old"),
  ];
  const lines = downloadsByFile(items, rows);
  expect(lines.map((l) => l.itemId)).toEqual(["a", "b", "c"]);
  expect(lines[0]).toEqual({ itemId: "a", names: ["Jay"], latest: "2026-12-07T10:05:00Z", count: 2, zips: 0, singles: 2 });
  expect(lines[1]).toEqual({ itemId: "b", names: ["J.M.", "K.L.", "Old"], latest: "2026-12-07T12:01:00Z", count: 4, zips: 0, singles: 4 });
  expect(lines[2]).toEqual({ itemId: "c", names: [], latest: null, count: 0, zips: 0, singles: 0 });
});

test("a count shows only when someone took a file more than once", () => {
  expect(timesNote({ names: ["J.M."], count: 2 })).toBe("2 times");
  expect(timesNote({ names: ["J.M.", "K.L."], count: 2 })).toBeNull();
  expect(timesNote({ names: ["J.M.", "K.L."], count: 3 })).toBe("3 times");
  expect(timesNote({ names: [], count: 0 })).toBeNull();
});

test("the summary counts files taken and downloads", () => {
  expect(downloadsSummary([{ count: 0 }, { count: 0 }])).toBe("No downloads yet");
  expect(downloadsSummary([])).toBe("No downloads yet");
  expect(downloadsSummary([{ count: 1 }])).toBe("1 of 1 file taken · 1 download");
  expect(downloadsSummary([{ count: 2 }, { count: 0 }, { count: 3 }])).toBe("2 of 3 files taken · 5 downloads");
});

test("the withdrawn line says how many downloads happened before", () => {
  expect(downloadsBefore(0)).toBe("no downloads happened before that.");
  expect(downloadsBefore(1)).toBe("1 download happened before that.");
  expect(downloadsBefore(3)).toBe("3 downloads happened before that.");
});

test("what ended a delivery: withdrawn, replaced (at the new release), or nothing", () => {
  const d1 = { id: "1", released_at: "2026-12-05T10:00:00Z", withdrawn_at: null, replaced_by: "2" };
  const d2 = { id: "2", released_at: "2026-12-06T10:00:00Z", withdrawn_at: "2026-12-06T11:00:00Z", replaced_by: null };
  const d3 = { id: "3", released_at: "2026-12-07T10:00:00Z", withdrawn_at: null, replaced_by: null };
  const all = [d1, d2, d3];
  expect(deliveryEnd(d1, all)).toEqual({ kind: "replaced", at: "2026-12-06T10:00:00Z" });
  expect(deliveryEnd(d2, all)).toEqual({ kind: "withdrawn", at: "2026-12-06T11:00:00Z" });
  expect(deliveryEnd(d3, all)).toBeNull();
  expect(deliveryEnd({ ...d1, replaced_by: "gone" }, all)).toEqual({ kind: "replaced", at: null });
  expect(earlierDeliveries(all, "3").map((d) => d.id)).toEqual(["2", "1"]);
  expect(earlierDeliveries(all, null).map((d) => d.id)).toEqual(["3", "2", "1"]);
});

test("members are you or another member", () => {
  expect(memberWord("me", "me")).toBe("you");
  expect(memberWord("other", "me")).toBe("another member");
  expect(memberWord(null, null)).toBe("another member");
  expect(memberWord("me", undefined)).toBe("another member");
});

// Download all (#384, mockup 384-log-A): a zip is one entry.
const z = (item_id: string, at: string, user_id: string | null, zip_id: string, display_name = "J.M."): LoggedDownload => ({
  ...dl(item_id, at, user_id, display_name),
  zip_id,
});
const ITEMS = [
  { id: "a", position: 1 },
  { id: "b", position: 2 },
  { id: "c", position: 3 },
];
// J.M.: a zip that stopped after a and b, then a whole zip; K.L.: b on its own; J.M. again: c on its own.
const ROWS = [
  z("a", "10:00", "jm", "z1"),
  z("b", "10:01", "jm", "z1"),
  z("a", "11:00", "jm", "z2"),
  z("b", "11:00", "jm", "z2"),
  z("c", "11:01", "jm", "z2"),
  dl("b", "12:00", "kl", "K.L."),
  dl("c", "12:30", "jm"),
];

test("each file's line says how it was taken once a zip took it", () => {
  const [a, b, c] = downloadsByFile(ITEMS, ROWS);
  expect([a.zips, a.singles, b.zips, b.singles, c.zips, c.singles]).toEqual([2, 0, 2, 1, 1, 1]);
  expect(takenNote(a)).toBe("2 zips");
  expect(takenNote(b)).toBe("2 zips, 1 single");
  expect(takenNote(c)).toBe("1 zip, 1 single");
  // no zip: #360's wording
  expect(takenNote({ names: ["J.M."], count: 2, zips: 0, singles: 2 })).toBe("2 times");
});

test("the summary counts a zip once", () => {
  expect(downloadsWord(ROWS)).toBe("2 zips, 2 single files");
  expect(downloadsWord(ROWS.slice(0, 2))).toBe("1 zip");
  expect(downloadsWord(ROWS.slice(5))).toBe("2 downloads");
  expect(downloadsSummary(downloadsByFile(ITEMS, ROWS), ROWS)).toBe("3 of 3 files taken · 2 zips, 2 single files");
  // two people who happen to send the same id are two zips
  expect(downloadsWord([z("a", "10:00", "jm", "same"), z("a", "10:00", "kl", "same")])).toBe("2 zips");
});

test("Every download: one line per zip at its start, newest first, partial zips say so", () => {
  const e = logEntries(ROWS, ITEMS);
  expect(e.map((x) => [x.kind, x.at.slice(11, 16), x.name])).toEqual([
    ["file", "12:30", "J.M."],
    ["file", "12:00", "K.L."],
    ["zip", "11:00", "J.M."],
    ["zip", "10:00", "J.M."],
  ]);
  const [, , whole, part] = e;
  if (whole.kind !== "zip" || part.kind !== "zip") throw new Error("zips");
  expect(whole.itemIds).toEqual(["a", "b", "c"]);
  expect(zipEntryWords(whole)).toBe("All 3 files as a zip");
  expect(part.itemIds).toEqual(["a", "b"]);
  expect(zipEntryWords(part)).toBe("Zip of 2 of 3 files");
  expect(zipEntryWords({ kind: "zip", at: "", name: "", itemIds: ["a"], of: 1 })).toBe("All 1 file as a zip");
});

test.describe("deliveredDetail (#601)", () => {
  const track = { kind: "version", file_name: "A master.wav", size_bytes: 1024, version_number: 2, approved_version_number: 2 };
  test("an approved track delivered as itself shows only its file name", () => {
    expect(deliveredDetail(track)).toBe("A master.wav");
  });
  test("a track never approved says so", () => {
    expect(deliveredDetail({ ...track, approved_version_number: null })).toBe("A master.wav · not approved");
  });
  test("a render or other version delivered for the approved one says which it stands for", () => {
    expect(deliveredDetail({ ...track, version_number: 3, approved_version_number: 2 })).toBe("A master.wav · stands for approved v2");
  });
  test("an extra file shows its size, not its name again", () => {
    expect(deliveredDetail({ kind: "file", file_name: "stems.zip", size_bytes: 3 * 1024 ** 3, version_number: null, approved_version_number: null })).toBe("3.0 GB");
  });
});
