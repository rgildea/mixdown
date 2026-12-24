"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { cx } from "./cx";

/**
 * A panel of details behind a small button (#310: the loudness match readout). The trigger is a button with
 * `aria-expanded`; a click, tap, Enter or Space opens the panel, and Esc, a click outside or a second press closes it
 * (Esc returns focus to the trigger). The panel is a non-modal `dialog` named by `label`, right after the trigger in the
 * DOM. Opening it moves focus to the panel itself (`tabIndex={-1}`), so a screen reader announces it and the keyboard can
 * scroll it when it's capped (arrows, Page Down: Safari won't scroll an area that can't take focus); Tab then moves on
 * through it, and Esc brings focus back to the trigger.
 *
 * Menu look (`surface-raised`, `line-strong` ring, `shadow-popover`). It's `position: fixed`, placed from the trigger,
 * so it floats over the player and never changes its height (#311), and a container that clips its overflow can't
 * cut it off. It opens below the trigger and right-aligned to it (`align="start"`: left-aligned, for a trigger at the
 * start of a line, like Stats, #190), kept inside the page gutter, or above when
 * there's no room below; it follows on scroll and resize. Where it fits neither way (a short window, a phone in landscape)
 * it goes on the roomier side, capped to it, and scrolls inside.
 */
export function Popover({
  label,
  trigger,
  children,
  triggerClassName,
  panelClassName,
  "aria-label": ariaLabel,
  "data-testid": testId,
  align = "end",
}: {
  /** The panel's accessible name. */
  label: string;
  /** The trigger's content. */
  trigger: ReactNode;
  children: ReactNode;
  triggerClassName?: string;
  /** The panel's width and inner layout. */
  panelClassName?: string;
  /** The trigger's accessible name, when its text alone doesn't say what it opens (it must contain that text). */
  "aria-label"?: string;
  "data-testid"?: string;
  /** Which edge of the trigger the panel lines up with: its right (`end`, the default) or its left (`start`). */
  align?: "start" | "end";
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<CSSProperties>({ visibility: "hidden" });
  const id = useId();

  // Place the panel against the trigger before it paints, and again on scroll or resize.
  useLayoutEffect(() => {
    if (!open) return;
    const put = () => {
      const t = triggerRef.current?.getBoundingClientRect();
      const p = panelRef.current;
      if (!t || !p) return;
      const gap = 6;
      // Its full height, even while capped (it scrolls inside then).
      const h = p.scrollHeight;
      const roomBelow = window.innerHeight - 8 - (t.bottom + gap);
      const roomAbove = t.top - gap - 8;
      // Below if it fits, else above if it fits there, else on the roomier side, capped to it, scrolling inside.
      const below = h <= roomBelow || (h > roomAbove && roomBelow >= roomAbove);
      const room = below ? roomBelow : roomAbove;
      const shown = Math.min(h, room);
      const vw = document.documentElement.clientWidth;
      // Lined up with the trigger's right (or left) edge, but kept 16 px (the page gutter) inside the viewport on both sides.
      const edge =
        align === "start"
          ? { left: Math.max(16, Math.min(t.left, vw - 16 - p.offsetWidth)) }
          : { right: Math.max(16, Math.min(vw - t.right, vw - 16 - p.offsetWidth)) };
      setPlace({ top: below ? t.bottom + gap : t.top - gap - shown, ...edge, maxHeight: room });
    };
    put();
    window.addEventListener("scroll", put, true);
    window.addEventListener("resize", put);
    return () => {
      window.removeEventListener("scroll", put, true);
      window.removeEventListener("resize", put);
      setPlace({ visibility: "hidden" });
    };
  }, [open, align]);

  // Focus the panel once it's open and placed (a hidden element can't take focus), once per opening, without scrolling
  // the page to it.
  const focused = useRef(false);
  const placed = place.visibility !== "hidden";
  useEffect(() => {
    if (!open) focused.current = false;
    else if (placed && !focused.current) {
      focused.current = true;
      panelRef.current?.focus({ preventScroll: true });
    }
  }, [open, placed]);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault(); // this Escape is used up: nothing else on the page acts on it too
      setOpen(false);
      // Back to the trigger when focus was on it or inside the panel (not when it was somewhere else on the page).
      if (rootRef.current?.contains(document.activeElement)) triggerRef.current?.focus();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  return (
    <span ref={rootRef} className="relative inline-flex">
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={ariaLabel}
        data-testid={testId}
        onClick={() => setOpen((o) => !o)}
        className={cx("cursor-pointer", triggerClassName)}
      >
        {trigger}
      </button>
      {open && (
        <div
          ref={panelRef}
          id={id}
          role="dialog"
          aria-label={label}
          tabIndex={-1}
          style={place}
          className={cx(
            "fixed z-50 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-card outline-none bg-surface-raised text-sm font-normal whitespace-normal text-muted shadow-popover ring-1 ring-line-strong",
            panelClassName,
          )}
        >
          {children}
        </div>
      )}
    </span>
  );
}
