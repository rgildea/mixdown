"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cx } from "./cx";

/** How long a mouse rests on the trigger before the tooltip opens. */
const HOVER_DELAY_MS = 300;

/**
 * A short explanation behind a small trigger (#227: what's playing). The trigger is a button whose description is the
 * tooltip (`aria-describedby`), so a screen reader hears it on focus. It opens after a short hover, on keyboard focus,
 * or on a tap (phones have no hover), and closes on Esc, a tap elsewhere, blur, or when the mouse leaves both the
 * trigger and the tooltip (so the pointer can move onto it to read it; WCAG 1.4.13).
 *
 * Styled like a menu (surface-raised, line-strong ring, popover shadow), under the trigger and right-aligned to it so it
 * stays on screen when the trigger ends a row. It's absolutely placed, so it covers what's below and never moves it.
 */
export function Tooltip({
  title,
  text,
  children,
  className,
  "data-testid": testId,
}: {
  /** The tooltip's first line, in the stronger text. */
  title: string;
  text: string;
  /** The trigger's content. */
  children: ReactNode;
  /** The trigger button's classes (e.g. `tagClasses()`). */
  className?: string;
  "data-testid"?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The pointer that pressed the trigger, so a tap's focus doesn't open it just for the click to close it again.
  const pressedBy = useRef<string | null>(null);
  const id = useId();

  const cancelHover = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => cancelHover, []);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    // Esc closes it wherever focus is (WCAG 1.4.13: dismissable without moving the pointer or focus).
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault(); // used up here: it doesn't also clear a marked range (#548) or close a dialog
      setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  return (
    <span
      ref={rootRef}
      className="relative inline-flex"
      onPointerEnter={(e) => {
        if (e.pointerType !== "mouse") return;
        cancelHover();
        timer.current = setTimeout(() => setOpen(true), HOVER_DELAY_MS);
      }}
      onPointerLeave={(e) => {
        if (e.pointerType !== "mouse") return;
        cancelHover();
        // Keyboard focus keeps it open: it closes on blur.
        if (!rootRef.current?.contains(document.activeElement)) setOpen(false);
      }}
    >
      <button
        type="button"
        aria-describedby={id}
        data-testid={testId}
        className={cx("cursor-default hover:ring-line-active", open && "ring-line-active", className)}
        onPointerDown={(e) => {
          pressedBy.current = e.pointerType;
        }}
        onFocus={() => {
          if (pressedBy.current === null) setOpen(true);
        }}
        onBlur={() => setOpen(false)}
        onClick={() => {
          const by = pressedBy.current;
          pressedBy.current = null;
          cancelHover();
          // A mouse click never closes what its hover opened; a tap, Enter or Space toggles.
          setOpen((o) => (by === "mouse" ? true : !o));
        }}
      >
        {children}
      </button>
      <span
        id={id}
        role="tooltip"
        hidden={!open}
        className="absolute top-full right-0 z-40 mt-1 w-max max-w-[min(18rem,calc(100vw-2rem))] rounded-card bg-surface-raised px-3 py-2.5 text-sm font-normal whitespace-normal text-muted shadow-popover ring-1 ring-line-strong"
      >
        <span className="block font-medium text-foreground">{title}</span>
        <span className="mt-0.5 block">{text}</span>
      </span>
    </span>
  );
}
