"use client";

import { useRef, type KeyboardEvent } from "react";
import { cx } from "@/components/ui";
import { LocalDate } from "@/components/local-date";

export type VersionOption = { id: string; version_number: number; created_at: string };

/**
 * The design system's VersionSwitcher (#87): a segmented radio group of a song's versions, oldest first,
 * each `v{n}` in mono over its upload date. The selected number is `accent-text`. A radio group's keyboard
 * model: Tab reaches the selected version, arrow keys move and select. More versions than fit scroll sideways
 * (the design's "Older" menu for 7+ versions isn't built yet).
 */
export function VersionSwitcher({
  versions,
  value,
  onChange,
}: {
  versions: readonly VersionOption[];
  value: string;
  onChange: (id: string) => void;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  function onKeyDown(e: KeyboardEvent, i: number) {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    const to = e.key === "Home" ? 0 : e.key === "End" ? versions.length - 1 : step ? (i + step + versions.length) % versions.length : null;
    if (to === null) return;
    e.preventDefault();
    refs.current[to]?.focus();
    onChange(versions[to].id);
  }

  return (
    <div className="max-w-full overflow-x-auto">
      <div
        role="radiogroup"
        aria-label="Mix version"
        className="inline-flex gap-0.5 rounded-control bg-surface-sunken p-[3px] ring-1 ring-line ring-inset"
      >
        {versions.map((v, i) => {
          const on = v.id === value;
          return (
            <button
              key={v.id}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              role="radio"
              aria-checked={on}
              tabIndex={on ? 0 : -1}
              onClick={() => !on && onChange(v.id)}
              onKeyDown={(e) => onKeyDown(e, i)}
              className={cx(
                "flex shrink-0 cursor-pointer flex-col items-start rounded-[4px] px-3 py-[5px] text-left",
                on ? "bg-surface-raised text-foreground ring-1 ring-line-strong" : "text-subtle hover:text-foreground",
              )}
            >
              <span className={cx("font-mono text-sm font-medium", on && "text-accent-text")}>v{v.version_number}</span>
              <span className="text-xs">
                <LocalDate iso={v.created_at} />
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
