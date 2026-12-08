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
};

/** What a delivered item needs here: its id, position and whether it's a track or an extra file. */
export type LogItem = { id: string; position: number };

/** Each file's line: who took it (one name per person, in the order they first took it), the latest time, how many. */
export type FileLog = { itemId: string; names: string[]; latest: string | null; count: number };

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
      return { itemId: item.id, names: [...people.values()], latest: mine.at(-1)?.downloaded_at ?? null, count: mine.length };
    });
}

/** "2 times" when one person took a file more than once; nothing when every download was a different person. */
export function timesNote(f: Pick<FileLog, "names" | "count">): string | null {
  return f.count > f.names.length ? `${f.count} times` : null;
}

/** "5 of 7 files taken · 9 downloads", or "No downloads yet". */
export function downloadsSummary(files: readonly Pick<FileLog, "count">[]): string {
  const total = files.reduce((n, f) => n + f.count, 0);
  if (total === 0) return "No downloads yet";
  const taken = files.filter((f) => f.count > 0).length;
  return `${taken} of ${files.length} ${files.length === 1 ? "file" : "files"} taken · ${total} ${total === 1 ? "download" : "downloads"}`;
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
