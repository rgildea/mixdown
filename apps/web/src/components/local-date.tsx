"use client";

/** A timestamp as a date in the viewer's own time zone ("Nov 22, 2026"). Client-only text, e.g. an aria-label. */
export function localDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" });
}

/** Renders a timestamp as a date in the viewer's own time zone. */
export function LocalDate({ iso }: { iso: string }) {
  return (
    <time dateTime={iso} suppressHydrationWarning>
      {localDate(iso)}
    </time>
  );
}
