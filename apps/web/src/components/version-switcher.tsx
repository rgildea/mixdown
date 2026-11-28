"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { cx } from "@/components/ui";
import { LocalDate, localDate } from "@/components/local-date";
import { pickerOrder } from "@/lib/version-rules";

export type VersionOption = { id: string; version_number: number; position: number; created_at: string; original_filename: string };

/**
 * The design system's VersionSwitcher, a dropdown (#142, variant B): a trigger showing the selected version
 * (`v3 · Nov 20, 2026`, the number in mono `accent-text`) that opens a custom listbox of every version, newest
 * first, each with its number, file name and upload date. The selected one carries a check; the keyboard
 * highlight is the `accent-surface` tint. Keyboard: ↓/↑ (or Enter/Space, as a button) open it, ↑↓/Home/End move,
 * Enter/Space pick, Esc closes; focus goes back to the trigger. Many versions scroll inside the menu. The song's
 * current version (#90) carries a "Current" tag, in the trigger and in the list. The studio gets "Manage versions…"
 * under the list (#138).
 */
export function VersionSwitcher({
  versions,
  value,
  currentId,
  onChange,
  onManage,
}: {
  versions: readonly VersionOption[];
  value: string;
  /** The song's current version (#90), tagged "Current". */
  currentId: string;
  onChange: (id: string) => void;
  /** The studio's "Manage versions…" at the bottom of the menu (#138); clients don't get it. */
  onManage?: () => void;
}) {
  const ordered = pickerOrder(versions);
  const selected = ordered.find((v) => v.id === value) ?? ordered[0];
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(value);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const id = useId();
  const optionId = (versionId: string) => `${id}-${versionId}`;

  function openMenu() {
    setActive(value);
    setOpen(true);
  }

  function close(refocus: boolean) {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  }

  function pick(versionId: string) {
    close(true);
    if (versionId !== value) onChange(versionId);
  }

  // Focus the list when it opens (so the keys work after a click too), and close on a press outside.
  useEffect(() => {
    if (!open) return;
    listRef.current?.focus();
    const away = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  // Keep the highlighted option in view in a long list.
  useEffect(() => {
    if (open) document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [open, active, id]);

  function onTriggerKeyDown(e: KeyboardEvent) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      openMenu();
    }
  }

  function onListKeyDown(e: KeyboardEvent) {
    const i = ordered.findIndex((v) => v.id === active);
    const last = ordered.length - 1;
    const to =
      e.key === "ArrowDown" ? Math.min(last, i + 1)
      : e.key === "ArrowUp" ? Math.max(0, i - 1)
      : e.key === "Home" ? 0
      : e.key === "End" ? last
      : null;
    if (to !== null) {
      e.preventDefault();
      setActive(ordered[to].id);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      pick(active);
    } else if (e.key === "Escape") {
      e.preventDefault();
      close(true);
    } else if (e.key === "Tab") {
      close(false);
    }
  }

  return (
    <div ref={rootRef} className="relative w-fit">
      {/* Outside the button, so a name built from it plus the button's content says "Mix version:" once. */}
      <span id={`${id}-label`} className="sr-only">
        Mix version:
      </span>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        id={`${id}-trigger`}
        // Named by a hidden "Mix version:" plus what it shows, so the date and Current tag are read out too.
        aria-labelledby={`${id}-label ${id}-trigger`}
        onClick={() => (open ? close(false) : openMenu())}
        onKeyDown={onTriggerKeyDown}
        className={cx(
          "inline-flex h-control cursor-pointer items-center gap-2 rounded-control bg-surface pr-2.5 pl-3 text-sm whitespace-nowrap text-foreground ring-1 transition-colors duration-[120ms] ring-inset hover:bg-surface-raised hover:ring-line-active",
          open ? "bg-surface-raised ring-line-active" : "ring-line-strong",
        )}
      >
        <span className="font-mono font-medium text-accent-text">v{selected.version_number}</span>
        <span className="text-subtle">
          · <LocalDate iso={selected.created_at} />
        </span>
        {selected.id === currentId && <CurrentTag />}
        <Chevron />
      </button>
      {open && (
        <div className="absolute top-[calc(100%+6px)] left-0 z-20 w-[min(26rem,calc(100vw-3rem))] rounded-card bg-surface-raised p-1 shadow-popover ring-1 ring-line-strong">
          <p id={`${id}-head`} className="px-2.5 pt-1.5 pb-1 text-xs font-medium text-subtle">
            {ordered.length} versions · newest first
          </p>
          <ul
            ref={listRef}
            id={`${id}-list`}
            role="listbox"
            tabIndex={-1}
            aria-label="Mix version"
            aria-activedescendant={optionId(active)}
            onKeyDown={onListKeyDown}
            // Focus leaving the list any other way (a screen reader's cursor, a script) closes it too.
            onBlur={(e) => {
              if (!rootRef.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
            }}
            className="max-h-80 overflow-y-auto"
          >
            {ordered.map((v) => {
              const on = v.id === value;
              return (
                <li
                  key={v.id}
                  id={optionId(v.id)}
                  role="option"
                  aria-selected={on}
                  aria-label={`v${v.version_number}${v.id === currentId ? " (current)" : ""}, ${v.original_filename}, ${localDate(v.created_at)}`}
                  onPointerEnter={() => setActive(v.id)}
                  onClick={() => pick(v.id)}
                  className={cx(
                    "flex cursor-pointer items-center gap-2 rounded-control px-2.5 py-[7px] text-sm",
                    v.id === active && "bg-accent-surface ring-1 ring-accent-line ring-inset",
                  )}
                >
                  <span className="flex w-4 shrink-0 text-accent-text">{on && <Check />}</span>
                  <span className="flex w-24 shrink-0 items-center gap-1.5">
                    <span className={cx("font-mono font-medium", on && "text-accent-text")}>v{v.version_number}</span>
                    {v.id === currentId && <CurrentTag />}
                  </span>
                  <span className="min-w-0 flex-1 truncate pr-2 font-mono text-xs text-faint">{v.original_filename}</span>
                  <span className="shrink-0 text-subtle">
                    <LocalDate iso={v.created_at} />
                  </span>
                </li>
              );
            })}
          </ul>
          {onManage && (
            <div className="mt-1 border-t border-line pt-1">
              <button
                type="button"
                onClick={() => {
                  close(false);
                  onManage();
                }}
                className="w-full cursor-pointer rounded-control px-2.5 py-[7px] text-left text-sm text-muted hover:bg-surface hover:text-foreground"
              >
                Manage versions…
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** The amber "Current" tag on a song's current version (#90): the accent badge look. */
export function CurrentTag() {
  return (
    <span className="rounded-control bg-accent-surface px-1.5 py-px text-xs font-medium leading-4 text-accent-text ring-1 ring-accent-line ring-inset">
      Current
    </span>
  );
}

function Chevron() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-subtle">
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}

function Check() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  );
}
