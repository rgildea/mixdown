// A storage cap per workspace (#573, ADR 0027): the refusal's words and the early check, shared by the browser and the
// server. The database decides (reserve_storage refuses MX507 before anything is signed); these only say it. Pure, so
// every edge case has a unit test.

/** reserve_storage's refusal: the workspace has no room for the file. Its detail is the bytes left, its hint the limit. */
export const STORAGE_FULL = "MX507";
/** reserve_storage's refusal past twice the limit, counting uploads cancelled in the last 2 hours (cancel-then-PUT). */
export const TOO_MANY_CANCELLED = "MX508";
export const TOO_MANY_CANCELLED_MESSAGE =
  "You cancelled a lot of uploads recently. Their room comes back within 2 hours: try again then.";
/** A finish or re-sign whose reservation is gone, due to the worker, or for another size: start a fresh upload. */
export const UPLOAD_EXPIRED = "MX410";

type Unit = { name: "KB" | "MB" | "GB"; bytes: number };
const KB: Unit = { name: "KB", bytes: 1024 };
const MB: Unit = { name: "MB", bytes: 1024 ** 2 };
const GB: Unit = { name: "GB", bytes: 1024 ** 3 };

/** The unit a size is said in: KB under 1 MB, MB under 1 GB, else GB. */
function unitOf(n: number): Unit {
  return n < MB.bytes ? KB : n < GB.bytes ? MB : GB;
}

/**
 * `n` in `unit`: whole KB and MB, GB with one decimal (a whole number of GB without it). `round` says which way:
 * a file's size rounds up and the room left rounds down, so the message never says a file fits when it doesn't.
 */
function inUnit(n: number, unit: Unit, round: "up" | "down"): string {
  const steps = unit === GB ? 10 : 1; // tenths of a GB
  const scaled = (n / unit.bytes) * steps;
  // The epsilon keeps an exact 20 GB from reading 20.1 (up) or 19.9 (down) after the float division.
  const whole = round === "up" ? Math.ceil(scaled - 1e-9) : Math.floor(scaled + 1e-9);
  const shown = whole % steps === 0 ? String(whole / steps) : (whole / steps).toFixed(1);
  return `${shown} ${unit.name}`;
}

/** The workspace's limit as the screens say it: "20 GB". */
export function formatLimit(limit: number): string {
  return inUnit(limit, unitOf(limit), "down");
}

/**
 * ADR 0027 point 7: "Not enough room: this file is 480 MB and your studio has 210 MB left of its 20 GB. Delete older
 * versions or extra files to make room." The room left is in the file's unit. A negative left (a studio over its limit,
 * by previews) says 0.
 */
export function storageRefusal(fileBytes: number, leftBytes: number, limitBytes: number): string {
  const unit = unitOf(fileBytes);
  return (
    `Not enough room: this file is ${inUnit(fileBytes, unit, "up")} and your studio has ` +
    `${inUnit(Math.max(leftBytes, 0), unit, "down")} left of its ${formatLimit(limitBytes)}. ` +
    "Delete older versions or extra files to make room."
  );
}

/** The early check before any hashing (ADR 0027 point 7): the refusal, or null when the file fits. */
export function earlyRefusal(fileBytes: number, usage: { used: number; limit: number }): string | null {
  const left = usage.limit - usage.used;
  return fileBytes > left ? storageRefusal(fileBytes, left, usage.limit) : null;
}

/** reserve_storage's MX507 error: its detail (bytes left) and hint (the limit), or null if they aren't numbers. */
export function parseStorageFull(error: { details?: string | null; hint?: string | null }): { left: number; limit: number } | null {
  const left = Number(error.details);
  const limit = Number(error.hint);
  return error.details && error.hint && Number.isSafeInteger(left) && Number.isSafeInteger(limit) ? { left, limit } : null;
}

/** A size as the usage display says it, in its own unit (KB, MB, or GB with one decimal). */
function formatSize(n: number, round: "up" | "down"): string {
  const v = Math.max(n, 0);
  return inUnit(v, unitOf(v), round);
}

/** How full a studio is, for the Storage card and the Projects warning (#573, mockup A). */
export type StorageUsage = {
  /** "12.4 GB": rounds up, so the display never says there's more room than reserve_storage will allow. */
  used: string;
  /** "7.6 GB": rounds down; "0 KB" for a studio over its limit (by previews). */
  left: string;
  limit: string;
  /** 0 to 100, for the meter. */
  percent: number;
  /** "near" from 90% used; "full" once less than 1% is left (no mix of any size fits). */
  state: "ok" | "near" | "full";
  /** Deletes the worker clears within the hour, still counted: "1.2 GB", or null when there are none. */
  freeing: string | null;
  /** Held by uploads in progress or left unfinished (an abandoned one counts until the worker's 2-hour check): or null. */
  held: string | null;
};

export function storageUsage(usage: { used: number; limit: number; pendingDelete: number; held: number }): StorageUsage {
  const { used, limit, pendingDelete, held } = usage;
  const left = limit - used;
  const fraction = limit > 0 ? used / limit : 1;
  return {
    used: formatSize(used, "up"),
    left: formatSize(left, "down"),
    limit: formatLimit(limit),
    percent: Math.min(100, Math.max(0, fraction * 100)),
    state: left < limit / 100 ? "full" : fraction >= 0.9 ? "near" : "ok",
    freeing: pendingDelete > 0 ? formatSize(pendingDelete, "up") : null,
    held: held > 0 ? formatSize(held, "up") : null,
  };
}
