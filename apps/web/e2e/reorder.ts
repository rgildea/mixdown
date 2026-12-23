import { expect, type Locator, type Page } from "@playwright/test";

// Shared by the specs that reorder a list from the keyboard (tracks, versions, new project files).

/**
 * Space has picked a row up: waits until `text` (e.g. "b: 02 of 02.") is announced AND dnd-kit listens for the arrows.
 * Its keyboard sensor adds its keydown listener in a `setTimeout(0)` after Space, and Chromium runs input before timers
 * on a busy page, so an arrow pressed as soon as the announcement shows can arrive first and be dropped (#438). A timer
 * queued now fires after dnd-kit's; the two frames before it let the lifted row be measured.
 */
export async function pickedUp(page: Page, text: string) {
  await expect(page.getByText(text, { exact: true })).toBeAttached();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r)))));
}

/**
 * Escape has cancelled a move: waits until `text` (e.g. "v3 stays where it was.") is announced AND focus is back on the
 * `handle` it started from. A lifted row's handle is hidden, so it loses focus, and dnd-kit gives it back a frame or so
 * after the announcement. Focus put on another handle in that gap is taken back, and Space lifts the first row (#910).
 */
export async function moveCancelled(page: Page, handle: Locator, text: string) {
  await expect(page.getByText(text, { exact: true })).toBeAttached();
  await expect(handle).toBeFocused();
}
