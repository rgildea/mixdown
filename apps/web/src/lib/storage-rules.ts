// A storage cap per workspace (#573, ADR 0027): the refusal's words and the early check, shared by the browser and the
// server. The database decides (reserve_storage refuses MX507 before anything is signed); these only say it. Pure, so
// every edge case has a unit test.

/** reserve_storage's refusal: the workspace has no room for the file. Its detail is the bytes left, its hint the limit. */
export const STORAGE_FULL = "MX507";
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
