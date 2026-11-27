"use client";

import { useEffect, useId, useRef, useState } from "react";
import { cx } from "./cx";

export type MenuItem = { label: string; onSelect: () => void; danger?: boolean; disabled?: boolean };

/**
 * A ⋯ actions menu (#246): an icon button that opens a short list of actions below it, right-aligned. WAI-ARIA menu
 * button pattern: Enter, Space or ArrowDown opens it on the first item; arrows move, Home/End jump, Escape or Tab
 * closes it, and a click outside closes it. Destructive items go last, in danger text.
 */
export function Menu({ label, items, className }: { label: string; items: MenuItem[]; className?: string }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  const enabled = items.map((it, i) => (it.disabled ? -1 : i)).filter((i) => i !== -1);
  const focusItem = (i: number) => itemRefs.current[i]?.focus();

  function openAt(which: "first" | "last") {
    setOpen(true);
    // After the list renders.
    requestAnimationFrame(() => focusItem(which === "first" ? enabled[0] : enabled[enabled.length - 1]));
  }

  function close(refocus = true) {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  }

  function onListKeyDown(e: React.KeyboardEvent) {
    const at = enabled.indexOf(itemRefs.current.findIndex((el) => el === document.activeElement));
    const move = (to: number) => {
      e.preventDefault();
      focusItem(enabled[(to + enabled.length) % enabled.length]);
    };
    if (e.key === "ArrowDown") move(at + 1);
    else if (e.key === "ArrowUp") move(at - 1);
    else if (e.key === "Home") move(0);
    else if (e.key === "End") move(enabled.length - 1);
    else if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "Tab") close(false);
  }

  return (
    <div ref={rootRef} className={cx("relative", className)}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => (open ? close() : openAt("first"))}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            openAt("first");
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            openAt("last");
          }
        }}
        className="inline-flex size-8 cursor-pointer items-center justify-center rounded-control text-muted transition-colors duration-[120ms] hover:bg-surface-raised hover:text-foreground aria-expanded:bg-surface-raised aria-expanded:text-foreground"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <circle cx="3.5" cy="8" r="1.4" />
          <circle cx="8" cy="8" r="1.4" />
          <circle cx="12.5" cy="8" r="1.4" />
        </svg>
      </button>
      {open && (
        <div
          id={id}
          role="menu"
          aria-label={label}
          onKeyDown={onListKeyDown}
          className="absolute top-[calc(100%+4px)] right-0 z-20 flex min-w-52 flex-col rounded-card bg-surface-raised p-1 shadow-popover ring-1 ring-line-strong"
        >
          {items.map((it, i) => (
            <button
              key={it.label}
              ref={(el) => {
                itemRefs.current[i] = el;
              }}
              type="button"
              role="menuitem"
              tabIndex={-1}
              disabled={it.disabled}
              onClick={() => {
                close(false);
                it.onSelect();
              }}
              className={cx(
                "flex cursor-pointer items-center rounded-control px-2.5 py-1.5 text-left text-sm whitespace-nowrap hover:bg-surface focus:bg-surface focus:outline-none disabled:cursor-default disabled:opacity-50",
                it.danger ? "text-danger" : "text-foreground",
                // A divider above the first destructive item.
                it.danger && i > 0 && !items[i - 1].danger && "mt-1 border-t border-line pt-2",
              )}
            >
              {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
