import "client-only";

import type { DialogHandle } from "@/components/ui";

/**
 * Moves focus to a dialog step's heading, when the button that changed the step went with the old one (#901). The heading
 * takes focus only from here on: with a `tabIndex` in the markup, `showModal()` would start on it, not the first control.
 */
export function focusHeading(heading: HTMLElement | null) {
  if (!heading) return;
  heading.tabIndex = -1;
  heading.focus();
}

/**
 * A ref for a message that replaces the control that had focus (`Alert` with `tabIndex={-1}`): focused as it appears,
 * which also has screen readers read it (a status region that mounts with its text already in it is often skipped).
 */
export const focusOnMount = (el: HTMLElement | null) => el?.focus();

/** Opens a dialog of steps on its first control, even if its heading took focus the last time. */
export function openAtFirstControl(dialog: DialogHandle | null, heading: HTMLElement | null) {
  heading?.removeAttribute("tabindex");
  dialog?.showModal();
}
