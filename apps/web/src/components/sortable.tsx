"use client";

import { useEffect, useRef } from "react";
import { KeyboardSensor, PointerSensor, useSensor, useSensors, type Announcements, type DropAnimation, type Modifier } from "@dnd-kit/core";
import { sortableKeyboardCoordinates, type useSortable } from "@dnd-kit/sortable";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { GripIcon } from "./grip-icon";
import { cx, type MenuItem } from "./ui";

/**
 * Shared pieces of drag to reorder (tracks #261, versions #248), built on dnd-kit (MIT, the approved lift-and-placeholder
 * prototype): pressing a handle lifts the row (a `DragOverlay` that follows the pointer), its place stays as an empty
 * slot that moves through the list, and the other rows slide around it. Only the handle drags (`touch-action: none`),
 * so a swipe anywhere else still scrolls. From the keyboard: Space picks up, the arrows move, Space drops, Escape cancels.
 */
export function useReorderSensors() {
  return useSensors(
    // A few pixels of movement first, so a tap on the handle doesn't start a drag.
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
}

export const reorderModifiers: Modifier[] = [restrictToVerticalAxis];

export const reorderDropAnimation: DropAnimation = { duration: 200, easing: "cubic-bezier(.2,.8,.2,1)" };

/** Screen-reader announcements in our words: `name` labels an item, `place` gives its 1-based place ("01" for tracks). */
export function reorderAnnouncements(name: (id: string) => string, place: (id: string) => string, total: string): Announcements {
  return {
    onDragStart: ({ active }) => `Picked up ${name(String(active.id))}, ${place(String(active.id))} of ${total}.`,
    onDragOver: ({ active, over }) => (over ? `${name(String(active.id))}: ${place(String(over.id))} of ${total}.` : ""),
    // A real move is announced by the list itself once it's saved ("Moved … to …"), so only a drop in place speaks here.
    onDragEnd: ({ active, over }) => (!over || over.id === active.id ? `${name(String(active.id))} stays where it was.` : ""),
    onDragCancel: ({ active }) => `${name(String(active.id))} stays where it was.`,
  };
}

type Sortable = ReturnType<typeof useSortable>;

/** The ⠿ handle: the only part of a row that drags. Not `disabled` while saving (that would drop focus): `busy` dims it. */
export function DragHandle({
  label,
  sortable,
  busy,
  lifted,
  describedBy,
  className,
}: {
  label: string;
  sortable: Pick<Sortable, "attributes" | "listeners" | "setActivatorNodeRef">;
  busy?: boolean;
  lifted?: boolean;
  describedBy?: string;
  className?: string;
}) {
  const { attributes, listeners, setActivatorNodeRef } = sortable;
  return (
    <button
      ref={setActivatorNodeRef}
      type="button"
      {...attributes}
      {...(busy ? {} : listeners)}
      aria-label={label}
      aria-describedby={describedBy}
      aria-roledescription="drag handle"
      aria-disabled={busy || undefined}
      className={cx(
        "inline-flex h-8 w-6 touch-none items-center justify-center rounded-control text-faint hover:text-foreground focus-visible:text-foreground aria-disabled:opacity-60",
        lifted ? "cursor-grabbing text-accent-text" : "cursor-grab",
        className,
      )}
    >
      <GripIcon />
    </button>
  );
}

/** A lifted row's look: raised, outlined, with a shadow, a touch larger. */
export const liftedClass = "cursor-grabbing rounded-control bg-surface-raised shadow-popover ring-1 ring-line-active scale-[1.02]";

/** The empty slot left where the lifted row was: same height, contents hidden, a sunken hatch. */
export const slotClass = "reorder-slot";

/** A dropped row glows amber for a moment (instead of a "Moved from" line, which changed the row's height). */
export function glowRow(el: HTMLElement | null) {
  if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const tint = getComputedStyle(el).getPropertyValue("--accent-surface").trim();
  if (tint) el.animate([{ backgroundColor: tint }, {}], { duration: 1200, easing: "ease-out" });
}

/**
 * Move up / Move down (#699, WCAG 2.5.7): a row's ⋯ menu items for a pointer user who can't drag. `place` is the row's
 * 0-based place and `count` the list's length: the first row has no Move up, the last no Move down. `move(by)` moves the
 * row one place (-1 up, 1 down), and focus goes back to the menu's ⋯ button when the row moves (and moves back, if the
 * save is refused): React moves a row's element to reorder the list, and an element that moves loses focus.
 */
export function useMoveItems(place: number, count: number, move: (by: -1 | 1) => void, disabled = false): MenuItem[] {
  const refocus = useRef<HTMLElement | null>(null);
  // When the row moves, and moves back if the save is refused, but only when focus was lost (it's on the page's body):
  // focus the user has put elsewhere, Undo say, stays there. Once the move has settled (`disabled` is the save in
  // flight) the row lets go, so a later change of place (another row's move or delete) never pulls focus here.
  useEffect(() => {
    if (document.activeElement === document.body) refocus.current?.focus();
    if (!disabled) refocus.current = null;
  }, [place, disabled]);
  const by = (step: -1 | 1) => () => {
    // The menu has put focus back on its ⋯ button by now.
    refocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    move(step);
  };
  return [
    ...(place > 0 ? [{ label: "Move up", onSelect: by(-1), disabled }] : []),
    ...(place < count - 1 ? [{ label: "Move down", onSelect: by(1), disabled }] : []),
  ];
}
