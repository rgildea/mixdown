import { formatSize } from "./delivery-file-rules";

// The studio's delivery log (#360, mockup A approved by RG 2026-12-08): who downloaded which delivered file when, and the project's
// earlier deliveries. Rows come from delivery_downloads (written by download_delivery_item when it approves a signed
// link, ADR 0025), so a row means "a link was handed out", not "the download finished". Pure, so the browser-free
// rules get unit tests (unit/delivery-log-rules.spec.ts).

/** One logged download, as delivery_downloads stores it. */
export type LoggedDownload = {
  item_id: string;
  delivery_id: string;
  user_id: string | null;
  display_name: string | null;
  downloaded_at: string;
  /** The Download all zip the row was part of (#384), or null for a single download. Optional in tests. */
  zip_id?: string | null;
};

/** What a delivered item needs here: its id, position and whether it's a track or an extra file. */
export type LogItem = { id: string; position: number };

/** Each file's line: who took it (one name per person, in the order they first took it), the latest time, how many. */
export type FileLog = { itemId: string; names: string[]; latest: string | null; count: number; zips: number; singles: number };

/** A download with no name (a guest who never typed one): the line still says someone took it. */
export const UNNAMED = "Someone on the link";

/** The name to show for a download: what the guest typed, trimmed, or UNNAMED. */
export function downloaderName(name: string | null): string {
  const n = name?.trim();
  return n ? n : UNNAMED;
}

/**
 * The client's downloads only: the studio's own (a member checking a file is logged too) don't count. A row whose user
 * was deleted (user_id null) was a guest's.
 */
export function clientDownloads<T extends Pick<LoggedDownload, "user_id">>(rows: readonly T[], memberIds: Iterable<string>): T[] {
  const members = new Set(memberIds);
  return rows.filter((r) => r.user_id === null || !members.has(r.user_id));
}

/** Newest first; ties by item, so the order is stable. */
export function newestFirst<T extends Pick<LoggedDownload, "downloaded_at" | "item_id">>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => Date.parse(b.downloaded_at) - Date.parse(a.downloaded_at) || a.item_id.localeCompare(b.item_id));
}

/**
 * One line per delivered item, in the delivery's order (mockup A): the people who took it, the latest download and the
 * count. A person is their user (named as they were last), or, once that user is deleted, the name copied at the time.
 */
export function downloadsByFile(items: readonly LogItem[], rows: readonly LoggedDownload[]): FileLog[] {
  const oldest = [...newestFirst(rows)].reverse();
  return [...items]
    .sort((a, b) => a.position - b.position)
    .map((item) => {
      const mine = oldest.filter((r) => r.item_id === item.id);
      const people = new Map<string, string>();
      for (const r of mine) people.set(r.user_id ?? `name:${downloaderName(r.display_name)}`, downloaderName(r.display_name));
      const zips = new Set(mine.filter((r) => r.zip_id).map(zipKey)).size;
      const singles = mine.filter((r) => !r.zip_id).length;
      return { itemId: item.id, names: [...people.values()], latest: mine.at(-1)?.downloaded_at ?? null, count: mine.length, zips, singles };
    });
}

/** "2 times" when one person took a file more than once; nothing when every download was a different person. */
export function timesNote(f: Pick<FileLog, "names" | "count">): string | null {
  return f.count > f.names.length ? `${f.count} times` : null;
}

// Download all (#384, mockup 384-log-A, RG picked 2026-12-08): each file of a zip is its own row (the per-file route
// signs and logs each), marked with the zip's id; the log counts and lists a zip once. A zip is one person's: its key is
// the user and the id, so a made-up id can only group the caller's own rows.

const zipKey = (r: Pick<LoggedDownload, "user_id" | "zip_id" | "display_name">) => `${r.user_id ?? `name:${downloaderName(r.display_name)}`}|${r.zip_id}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** How many zips and single downloads the rows hold: each zip once, each single download once. */
export function downloadCounts(rows: readonly LoggedDownload[]): { zips: number; singles: number } {
  return { zips: new Set(rows.filter((r) => r.zip_id).map(zipKey)).size, singles: rows.filter((r) => !r.zip_id).length };
}

/** "2 zips, 2 single files" when any zip is among the rows, else "9 downloads". */
export function downloadsWord(rows: readonly LoggedDownload[]): string {
  const { zips, singles } = downloadCounts(rows);
  if (zips === 0) return plural(singles, "download");
  return singles === 0 ? plural(zips, "zip") : `${plural(zips, "zip")}, ${plural(singles, "single file")}`;
}

/**
 * How a file was taken, after its people and time: "2 zips, 1 single" once a zip took it; "2 times" as before (#360)
 * when only single downloads did and someone took it more than once; nothing otherwise.
 */
export function takenNote(f: Pick<FileLog, "names" | "count" | "zips" | "singles">): string | null {
  if (f.zips === 0) return timesNote(f);
  return f.singles === 0 ? plural(f.zips, "zip") : `${plural(f.zips, "zip")}, ${plural(f.singles, "single")}`;
}

/** "5 of 7 files taken · 9 downloads" (or "· 2 zips, 2 single files"), or "No downloads yet". */
export function downloadsSummary(files: readonly Pick<FileLog, "count">[], rows?: readonly LoggedDownload[]): string {
  const total = files.reduce((n, f) => n + f.count, 0);
  if (total === 0) return "No downloads yet";
  const taken = files.filter((f) => f.count > 0).length;
  return `${taken} of ${files.length} ${files.length === 1 ? "file" : "files"} taken · ${rows ? downloadsWord(rows) : plural(total, "download")}`;
}

/** One line of Every download: a single file, or a whole zip (its files in delivery order, and how many it should have had). */
export type LogEntry =
  | { kind: "file"; at: string; name: string; itemId: string }
  | { kind: "zip"; at: string; name: string; itemIds: string[]; of: number };

/**
 * Every download, newest first (mockup 384-log-A-open): a single download is a line; a zip is one line at the time it
 * started (its first row), with the files it got links for. `items` is the delivery's files in order; a zip that got
 * fewer than all of them stopped or was cancelled partway.
 */
export function logEntries(rows: readonly LoggedDownload[], items: readonly LogItem[]): LogEntry[] {
  const order = new Map([...items].sort((a, b) => a.position - b.position).map((it, i) => [it.id, i]));
  const zips = new Map<string, LoggedDownload[]>();
  const out: LogEntry[] = [];
  for (const r of rows) {
    if (!r.zip_id) out.push({ kind: "file", at: r.downloaded_at, name: downloaderName(r.display_name), itemId: r.item_id });
    else zips.set(zipKey(r), [...(zips.get(zipKey(r)) ?? []), r]);
  }
  for (const zr of zips.values()) {
    const first = [...newestFirst(zr)].reverse()[0];
    const itemIds = [...new Set(zr.map((r) => r.item_id))].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
    out.push({ kind: "zip", at: first.downloaded_at, name: downloaderName(first.display_name), itemIds, of: items.length });
  }
  return out.sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || (a.kind === b.kind ? 0 : a.kind === "zip" ? -1 : 1));
}

/** "All 7 files as a zip", or "Zip of 3 of 7 files" when it got links for only some. */
export function zipEntryWords(e: Extract<LogEntry, { kind: "zip" }>): string {
  return e.itemIds.length >= e.of ? `All ${plural(e.of, "file")} as a zip` : `Zip of ${e.itemIds.length} of ${plural(e.of, "file")}`;
}

/** "3 downloads happened before that." for the line after a withdrawal (#541, #584), which reads "…any more; " first. */
export function downloadsBefore(n: number): string {
  if (n === 0) return "no downloads happened before that.";
  return `${n} ${n === 1 ? "download" : "downloads"} happened before that.`;
}

/** A delivery as the Earlier deliveries list needs it. */
export type LogDelivery = {
  id: string;
  released_at: string;
  withdrawn_at: string | null;
  replaced_by: string | null;
};

/** What ended an earlier delivery: withdrawn, or replaced by Release again (at that release's time). */
export type DeliveryEnd = { kind: "withdrawn"; at: string } | { kind: "replaced"; at: string | null } | null;

export function deliveryEnd(d: LogDelivery, all: readonly LogDelivery[]): DeliveryEnd {
  if (d.withdrawn_at) return { kind: "withdrawn", at: d.withdrawn_at };
  if (d.replaced_by) return { kind: "replaced", at: all.find((x) => x.id === d.replaced_by)?.released_at ?? null };
  return null;
}

/** Every delivery but the active one, newest first. */
export function earlierDeliveries<T extends LogDelivery>(all: readonly T[], activeId: string | null): T[] {
  return all.filter((d) => d.id !== activeId).sort((a, b) => Date.parse(b.released_at) - Date.parse(a.released_at));
}

/** "you" or "another member": member names aren't readable across the studio (profiles: own row only). */
export function memberWord(userId: string | null, me: string | null | undefined): string {
  return userId !== null && userId === me ? "you" : "another member";
}

/** A delivered item as the one list of the Delivery page shows it (#601): the record's facts beside its downloads. */
export type DeliveredItem = {
  kind: string;
  file_name: string;
  size_bytes: number;
  version_number: number | null;
  approved_version_number: number | null;
};

/**
 * The mono line under a delivered file's name (#601, mockup C), the delivery record's facts: a track's file name and
 * what it stands for ("not approved", or "stands for approved vN" when a delivery render or another version went out
 * for the approved one); an extra file's size. The hash is added by the page (hidden on phones).
 */
export function deliveredDetail(item: DeliveredItem): string {
  if (item.kind !== "version") return formatSize(item.size_bytes);
  if (item.approved_version_number === null) return `${item.file_name} · not approved`;
  if (item.approved_version_number !== item.version_number) return `${item.file_name} · stands for approved v${item.approved_version_number}`;
  return item.file_name;
}
