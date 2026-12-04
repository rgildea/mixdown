"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { cx } from "@/components/ui";
import { parseTheme, themeCookie, THEMES, type Theme } from "@/lib/theme-rules";
import { onThemeChange } from "@/components/theme-events";

const LABELS: Record<Theme, string> = { dark: "Dark", light: "Light", system: "System" };

function readTheme(): Theme {
  return parseTheme(document.documentElement.dataset.theme);
}

/** Puts a choice on the page at once and in the cookie for the next page the server renders (no round trip). */
function setTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  document.cookie = themeCookie(theme, location.protocol === "https:");
}

/**
 * The theme switch (#242, design A): a 32 px button with a half-filled circle in every page's header, the studio's and
 * the client's, opening a menu: Dark, Light, System ("Follows your device"), the current one checked. WAI-ARIA menu
 * button with `menuitemradio` items: Enter, Space or ArrowDown opens it on the checked item; arrows move, Home/End
 * jump, Escape closes it (focus back to the button), Tab or a click outside closes it. A pick applies at once.
 */
export function ThemeSwitch({ className }: { className?: string }) {
  // The server renders the button the same for every theme; the check marks follow once hydrated.
  const theme = useSyncExternalStore(onThemeChange, readTheme, () => null);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    if (!open) return;
    itemRefs.current[Math.max(0, THEMES.indexOf(readTheme()))]?.focus();
    const away = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  function close(refocus: boolean) {
    setOpen(false);
    if (refocus) buttonRef.current?.focus();
  }

  function onItemKey(e: React.KeyboardEvent, i: number) {
    const n = THEMES.length;
    const to = { ArrowDown: (i + 1) % n, ArrowUp: (i - 1 + n) % n, Home: 0, End: n - 1 }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      itemRefs.current[to]?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      close(true);
    } else if (e.key === "Tab") setOpen(false);
  }

  return (
    <div ref={rootRef} className={cx("relative inline-flex", className)}>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Theme"
        data-testid="theme-switch"
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className="inline-flex size-8 cursor-pointer items-center justify-center rounded-control bg-surface text-muted ring-1 ring-line-strong ring-inset hover:bg-surface-raised hover:text-foreground aria-expanded:text-foreground aria-expanded:ring-line-active"
      >
        <HalfCircle />
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Theme"
          className="absolute top-[calc(100%+6px)] right-0 z-50 flex w-56 flex-col rounded-control bg-surface-raised p-1 text-left shadow-popover ring-1 ring-line-strong"
        >
          <p aria-hidden="true" className="px-2.5 pt-1.5 pb-1 text-xs text-subtle">
            Theme
          </p>
          {THEMES.map((t, i) => (
            <button
              key={t}
              ref={(el) => {
                itemRefs.current[i] = el;
              }}
              type="button"
              role="menuitemradio"
              aria-checked={theme === t}
              tabIndex={-1}
              onClick={() => {
                setTheme(t);
                close(true);
              }}
              onKeyDown={(e) => onItemKey(e, i)}
              className={cx(
                "flex cursor-pointer items-center gap-2 rounded-[4px] px-2.5 py-[7px] text-sm text-foreground outline-none hover:bg-surface focus-visible:ring-1 focus-visible:ring-focus-ring",
                theme === t && "bg-accent-surface ring-1 ring-accent-line ring-inset hover:bg-accent-surface",
              )}
            >
              <span aria-hidden="true" className="w-3.5 text-accent-text">
                {theme === t ? "✓" : ""}
              </span>
              {LABELS[t]}
              {t === "system" && <span className="ml-auto text-xs text-subtle">Follows your device</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** The theme button's icon: a circle, half filled. */
function HalfCircle() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 2.5a5.5 5.5 0 0 1 0 11z" fill="currentColor" />
    </svg>
  );
}
