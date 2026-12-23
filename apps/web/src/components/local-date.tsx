"use client";

import { useSyncExternalStore } from "react";
import { relativeAge } from "@/lib/project-rules";

/** A timestamp as a date in the viewer's own time zone ("Nov 22, 2026"). Client-only text, e.g. an aria-label. */
export function localDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" });
}

/** "Nov 30": a day in the viewer's time zone, no year (the withdrawn line and record summaries, #235). */
export function localDay(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** "Sun, Dec 20": a day with its weekday, no year (a review link's closing date, #608). */
export function localWeekday(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

/** "Nov 27 14:02": a day and 24-hour time in the viewer's time zone (the approval record, #235). */
export function localDayTime(iso: string): string {
  return `${localDay(iso)} ${localTime(iso)}`;
}

/** "14:02": a 24-hour time in the viewer's time zone. */
export function localTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

/** "UTC−5", "UTC+5:30", "UTC": the viewer's offset now. */
export function utcOffset(d = new Date()): string {
  const m = -d.getTimezoneOffset();
  if (m === 0) return "UTC";
  const h = Math.floor(Math.abs(m) / 60);
  const min = Math.abs(m) % 60;
  return `UTC${m < 0 ? "−" : "+"}${h}${min ? `:${String(min).padStart(2, "0")}` : ""}`;
}

const noSubscribe = () => () => {};

/**
 * Renders a timestamp in the viewer's own time zone. `format`: "date" (default), "day", "weekday" or "dayTime". The text is
 * rendered only in the browser: the server doesn't know the viewer's time zone, and React doesn't patch a mismatched
 * text during hydration (suppressHydrationWarning only silences it), so a server-rendered time would stay in UTC (#235).
 */
export function LocalDate({ iso, format = "date" }: { iso: string; format?: "date" | "day" | "weekday" | "dayTime" }) {
  const text = useSyncExternalStore(
    noSubscribe,
    () =>
      format === "day"
        ? localDay(iso)
        : format === "weekday"
          ? localWeekday(iso)
          : format === "dayTime"
            ? localDayTime(iso)
            : localDate(iso),
    () => null,
  );
  return <time dateTime={iso}>{text}</time>;
}

// The clock RelativeDate reads: one value per minute, shared by every date on the page, so the snapshot stays the
// same between renders and the text moves on while the page is open.
let minuteNow = Date.now();
// Set once the last date unmounts: the next read takes the time afresh, so a page navigated back to later doesn't
// render its first frame with the old time.
let minuteStale = false;
const minuteListeners = new Set<() => void>();
let minuteTimer: ReturnType<typeof setInterval> | undefined;
function readMinute() {
  if (minuteStale) {
    minuteNow = Date.now();
    minuteStale = false;
  }
  return minuteNow;
}
function subscribeMinute(onChange: () => void) {
  if (!minuteListeners.size) {
    minuteNow = Date.now();
    minuteTimer = setInterval(() => {
      minuteNow = Date.now();
      minuteListeners.forEach((l) => l());
    }, 60_000);
  }
  minuteListeners.add(onChange);
  return () => {
    minuteListeners.delete(onChange);
    if (!minuteListeners.size) {
      clearInterval(minuteTimer);
      minuteStale = true;
    }
  };
}

/**
 * "2 h ago" for the last week, then the date (UPDATED on the Projects list, #697). In the browser only, like LocalDate,
 * with the date in the viewer's time zone; the age follows the viewer's clock, a minute at a time. `midSentence` writes
 * "just now" after other words ("Opened just now", #727).
 */
export function RelativeDate({ iso, midSentence = false }: { iso: string; midSentence?: boolean }) {
  const now = useSyncExternalStore(subscribeMinute, readMinute, () => null);
  const age = now === null ? null : (relativeAge(iso, now) ?? localDate(iso));
  return <time dateTime={iso}>{midSentence && age === "Just now" ? "just now" : age}</time>;
}

/** The viewer's UTC offset as text, after hydration (the server doesn't know the viewer's time zone). */
export function LocalOffset() {
  const offset = useSyncExternalStore(noSubscribe, () => utcOffset(), () => null);
  return <span>{offset ?? "UTC"}</span>;
}

// When the page was last about to print: refreshed by the beforeprint event, read by PrintedAt.
let printedAt = Date.now();
function subscribePrint(onChange: () => void) {
  const on = () => {
    printedAt = Date.now();
    onChange();
  };
  window.addEventListener("beforeprint", on);
  return () => window.removeEventListener("beforeprint", on);
}

/** "Printed Dec 1, 2026 10:15 UTC−5": when the page was printed, refreshed as the print dialog opens (#235). */
export function PrintedAt() {
  const at = useSyncExternalStore(subscribePrint, () => printedAt, () => null);
  if (at === null) return null;
  const now = new Date(at);
  const iso = now.toISOString();
  return (
    <time dateTime={iso}>
      Printed {localDate(iso)} {now.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}{" "}
      {utcOffset(now)}
    </time>
  );
}
