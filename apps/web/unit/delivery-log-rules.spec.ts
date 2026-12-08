// The studio's delivery log (#360).
import { expect, test } from "@playwright/test";
import {
  clientDownloads,
  deliveryEnd,
  downloaderName,
  downloadsBefore,
  downloadsByFile,
  downloadsSummary,
  earlierDeliveries,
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
  expect(lines[0]).toEqual({ itemId: "a", names: ["Jay"], latest: "2026-12-07T10:05:00Z", count: 2 });
  expect(lines[1]).toEqual({ itemId: "b", names: ["J.M.", "K.L.", "Old"], latest: "2026-12-07T12:01:00Z", count: 4 });
  expect(lines[2]).toEqual({ itemId: "c", names: [], latest: null, count: 0 });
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
