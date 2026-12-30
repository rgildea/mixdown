"use client";

import Link from "next/link";
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { cx } from "./cx";

export type MenuItem = {
  label: string;
  /** A muted second line under the label (the project menu's "Record client review…", #462). */
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  /** Starts the group after the divider, when its first item isn't destructive (the project menu's Archive, #462). */
  divider?: boolean;
} & ({ onSelect: () => void; href?: never } | { href: string; onSelect?: never });

/**
 * A ⋯ actions menu (#246): an icon button that opens a short list of actions below it, right-aligned. WAI-ARIA menu
 * button pattern: Enter, Space or ArrowDown opens it on the first item; arrows move, Home/End jump, Escape or Tab
 * closes it, and a click outside closes it. Destructive items go last, in danger text, after a divider (above the first
 * destructive item, or above an item marked `divider`). An item is an action, or a link (`href`) to another page.
 * `variant="secondary"` draws the trigger as a secondary button, for a page header beside other buttons (#462). `trigger`
 * puts words in it instead of the ⋯ (a client's name, #434), which `label` must then contain; `heading` is text above
 * the items.
 *
 * The list is `position: fixed`, placed from the trigger, so a container that clips its overflow (the track sheet's
 * rounded table) can't cut it off, and above the reorder notice (z-40). It opens below, or above when there's no room
 * below, and follows on scroll. It's right-aligned to the trigger, shifted right when that would cross the left edge.
 *
 * One item at a time is highlighted (`data-active`, #495), whatever moved there: the pointer or the keys. Hovering an
 * item focuses it, so the keys carry on from it; leaving the list clears the highlight. Opened with a click, focus still
 * goes to the first item but nothing is highlighted until the pointer or a key moves; Enter or Space then highlights
 * the focused item rather than running it. The highlight is the keyboard's
 * focus indicator too, so items skip the global focus ring (globals.css).
 */
export function Menu({
  label,
  items,
  className,
  variant = "ghost",
  trigger,
  heading,
}: {
  label: string;
  items: MenuItem[];
  className?: string;
  variant?: "ghost" | "secondary";
  trigger?: ReactNode;
  heading?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  // The highlighted item's index, or -1 for none.
  const [active, setActive] = useState(-1);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLElement | null)[]>([]);
  const listRef = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<CSSProperties>({ visibility: "hidden" });
  const id = useId();

  // Place the list against the trigger before it paints, and again on scroll or resize.
  useLayoutEffect(() => {
    if (!open) return;
    const put = () => {
      const t = triggerRef.current?.getBoundingClientRect();
      const h = listRef.current?.offsetHeight ?? 0;
      const w = listRef.current?.offsetWidth ?? 0;
      const vw = document.documentElement.clientWidth;
      if (!t) return;
      const gap = 4;
      const below = t.bottom + gap + h <= window.innerHeight - 8 || t.top - gap - h < 8;
      setPlace({
        top: below ? t.bottom + gap : t.top - gap - h,
        // Right-aligned to the trigger, but never past the left edge (the project's ⋯ sits at the left on a phone, #462).
        right: Math.max(8, Math.min(vw - t.right, vw - 8 - w)),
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
      if (!rootRef.current?.contains(e.target as Node)) {
        setOpen(false);
        setActive(-1);
      }
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  const enabled = items.map((it, i) => (it.disabled ? -1 : i)).filter((i) => i !== -1);
  const focusItem = (i: number) => {
    setActive(i);
    itemRefs.current[i]?.focus();
  };
  // The divider goes above the first item of the last group: the first marked `divider`, else the first destructive one.
  const marked = items.findIndex((it) => it.divider);
  const dividerAt = marked !== -1 ? marked : items.findIndex((it) => it.danger);

  /** Opens on the first or last item; `highlight` is false when a pointer opened it, so nothing looks picked yet. */
  function openAt(which: "first" | "last", highlight = true) {
    const i = which === "first" ? enabled[0] : enabled[enabled.length - 1];
    // The highlight renders with the list, so a key pressed as soon as focus lands already sees it: set a frame later,
    // the first ArrowDown only highlighted the first item instead of moving on (#656).
    setOpen(true);
    setActive(highlight ? i : -1);
    // Focus after the list renders.
    requestAnimationFrame(() => itemRefs.current[i]?.focus());
  }

  function close(refocus = true) {
    setOpen(false);
    setActive(-1);
    if (refocus) triggerRef.current?.focus();
  }

  function onListKeyDown(e: React.KeyboardEvent) {
    const at = enabled.indexOf(itemRefs.current.findIndex((el) => el === document.activeElement));
    const move = (to: number) => {
      e.preventDefault();
      focusItem(enabled[(to + enabled.length) % enabled.length]);
    };
    // Nothing highlighted yet (opened with a click, or the pointer left): the first arrow highlights the focused item,
    // and Enter or Space only highlights it too, so the keys never run an item that doesn't look picked (#495).
    const unpicked = active === -1 && at !== -1;
    if (unpicked && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      focusItem(enabled[at]);
      return;
    }
    const step = unpicked ? 0 : 1;
    if (e.key === "ArrowDown") move(at + step);
    else if (e.key === "ArrowUp") move(at - step);
    else if (e.key === "Home") move(0);
    else if (e.key === "End") move(enabled.length - 1);
    else if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "Tab") close(false);
    else if (e.key === " " && document.activeElement instanceof HTMLAnchorElement) {
      // A link item activates on Space too, like a button item (WAI-ARIA menu keys).
      e.preventDefault();
      document.activeElement.click();
    }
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
        // A click from Enter or Space has no pointer press (detail 0): that one opens highlighted, like ArrowDown.
        onClick={(e) => (open ? close() : openAt("first", e.detail === 0))}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            openAt("first");
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            openAt("last");
          } else if (e.key === "Escape" && open) {
            // Escape before focus has reached the list (it moves a frame after the open) closes the menu too, and
            // only the menu: not a dialog the menu is in (#699, Manage versions).
            e.preventDefault();
            close();
          }
        }}
        className={cx(
          "inline-flex cursor-pointer items-center justify-center rounded-control transition-colors duration-[120ms]",
          variant === "ghost"
            ? "size-8 text-muted hover:bg-surface-raised hover:text-foreground aria-expanded:bg-surface-raised aria-expanded:text-foreground"
            : cx(trigger ? "h-control min-w-0 gap-1.5 px-2.5 text-sm font-medium" : "size-control", "bg-surface text-foreground ring-1 ring-line-strong ring-inset hover:bg-surface-raised hover:ring-line-active aria-expanded:bg-surface-raised aria-expanded:ring-line-active"),
        )}
      >
        {trigger ?? (
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <circle cx="3.5" cy="8" r="1.4" />
            <circle cx="8" cy="8" r="1.4" />
            <circle cx="12.5" cy="8" r="1.4" />
          </svg>
        )}
      </button>
      {open && (
        <div
          ref={listRef}
          id={id}
          role="menu"
          style={place}
          aria-label={label}
          onKeyDown={onListKeyDown}
          onPointerLeave={() => setActive(-1)}
          className="fixed z-50 flex min-w-52 flex-col rounded-card bg-surface-raised p-1 shadow-popover ring-1 ring-line-strong"
        >
          {heading && (
            <div role="none" className="mb-1 border-b border-line px-2.5 py-1.5 text-sm">
              {heading}
            </div>
          )}
          {items.map((it, i) => {
            const ref = (el: HTMLElement | null) => {
              itemRefs.current[i] = el;
            };
            const hintId = it.hint ? `${id}-${i}-hint` : undefined;
            const className = cx(
              "flex cursor-pointer flex-col items-start rounded-control px-2.5 py-1.5 text-left text-sm whitespace-nowrap data-active:bg-surface disabled:cursor-default disabled:opacity-50",
              it.danger ? "text-danger" : "text-foreground",
              i === dividerAt && i > 0 && "mt-1 border-t border-line pt-2",
            );
            const body = (
              <>
                <span>{it.label}</span>
                {it.hint && (
                  <span id={hintId} className="max-w-56 text-xs whitespace-normal text-subtle">
                    {it.hint}
                  </span>
                )}
              </>
            );
            // The hint describes the item rather than naming it: the item's name stays its label.
            const a11y = { role: "menuitem", tabIndex: -1, "aria-label": it.hint ? it.label : undefined, "aria-describedby": hintId };
            const highlight = {
              "data-active": active === i || undefined,
              // Hovering moves the highlight and focus here, so the keys carry on from this item (#495).
              onPointerMove: active === i ? undefined : () => (it.disabled ? setActive(-1) : focusItem(i)),
            };
            return it.href !== undefined ? (
              <Link key={it.label} ref={ref} href={it.href} {...a11y} {...highlight} onClick={() => close(false)} className={className}>
                {body}
              </Link>
            ) : (
              <button
                key={it.label}
                ref={ref}
                type="button"
                {...a11y}
                {...highlight}
                disabled={it.disabled}
                onClick={() => {
                  // Focus goes back to the trigger first, so a dialog the item opens returns focus there on close.
                  close();
                  it.onSelect();
                }}
                className={className}
              >
                {body}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
