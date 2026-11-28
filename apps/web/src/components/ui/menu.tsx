"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { cx } from "./cx";

export type MenuItem = { label: string; onSelect: () => void; danger?: boolean; disabled?: boolean };

/**
 * A ⋯ actions menu (#246): an icon button that opens a short list of actions below it, right-aligned. WAI-ARIA menu
 * button pattern: Enter, Space or ArrowDown opens it on the first item; arrows move, Home/End jump, Escape or Tab
 * closes it, and a click outside closes it. Destructive items go last, in danger text.
 *
 * The list is `position: fixed`, placed from the trigger, so a container that clips its overflow (the track sheet's
 * rounded table) can't cut it off, and above the reorder notice (z-40). It opens below, or above when there's no room
 * below, and follows on scroll.
 */
export function Menu({ label, items, className }: { label: string; items: MenuItem[]; className?: string }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const listRef = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<CSSProperties>({ visibility: "hidden" });
  const id = useId();

  // Place the list against the trigger before it paints, and again on scroll or resize.
  useLayoutEffect(() => {
    if (!open) return;
    const put = () => {
      const t = triggerRef.current?.getBoundingClientRect();
      const h = listRef.current?.offsetHeight ?? 0;
      if (!t) return;
      const gap = 4;
      const below = t.bottom + gap + h <= window.innerHeight - 8 || t.top - gap - h < 8;
      setPlace({
        top: below ? t.bottom + gap : t.top - gap - h,
        right: Math.max(8, document.documentElement.clientWidth - t.right),
      });
    };
    put();
    window.addEventListener("scroll", put, true);
    window.addEventListener("resize", put);
    return () => {
      window.removeEventListener("scroll", put, true);
      window.removeEventListener("resize", put);
      setPlace({ visibility: "hidden" });
    };
  }, [open]);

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
          ref={listRef}
          id={id}
          role="menu"
          style={place}
          aria-label={label}
          onKeyDown={onListKeyDown}
          className="fixed z-50 flex min-w-52 flex-col rounded-card bg-surface-raised p-1 shadow-popover ring-1 ring-line-strong"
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
