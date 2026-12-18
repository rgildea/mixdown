import "client-only";
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui";

/**
 * The A/B button (#651, spec docs/specs/141-reference-tracks section 1): beside the version picker, it names where one
 * press goes (`A/B v2`) and flips there; so does `B` while focus is in the player card (`data-ab-scope`; #701 X5, WCAG
 * 2.1.4: a one-key shortcut only where it's meant), outside a text field, a dialog, a popover or a menu. A phone shows the flip icon and the target only, so the version's name keeps its room; the name read out
 * stays "A/B v2".
 */
export function AbButton({ targetNumber, onFlip }: { targetNumber: number; onFlip: () => void }) {
  // The latest flip, so the key listener is added once and never flips to a stale target.
  const flip = useRef(onFlip);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    flip.current = onFlip;
  }, [onFlip]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "b" && e.key !== "B") return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.defaultPrevented) return;
      if (!(e.target instanceof Node) || !button.current?.closest("[data-ab-scope]")?.contains(e.target)) return;
      if (typesText(e.target)) return;
      e.preventDefault();
      flip.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return (
    <Button
      ref={button}
      onClick={onFlip}
      title={`Flip to v${targetNumber} (B)`}
      aria-keyshortcuts="B"
      className="shrink-0 gap-1.5 pr-3 pl-2.5"
      data-testid="ab"
    >
      <FlipIcon />
      <span className="max-sm:sr-only">A/B</span>
      <span className="font-mono text-subtle">v{targetNumber}</span>
    </Button>
  );
}

/** A key pressed here types (a field, an editable area) or belongs to an open dialog, popover or menu, not the page. */
function typesText(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.matches("input, textarea, select") ||
    target.closest('dialog, [role="dialog"], [role="listbox"], [role="menu"]') !== null
  );
}

function FlipIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-muted">
      <path d="M2 5h10l-2.5-2.5M14 11H4l2.5 2.5" />
    </svg>
  );
}
