import { expect, type Page } from "@playwright/test";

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
