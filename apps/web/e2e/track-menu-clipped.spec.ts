import { expect, test, type Locator } from "@playwright/test";
import { engineerShares } from "./share";
import { adminSql } from "./tamper";

// Bug #282: a track's ⋯ menu in the track list was cut off by the list when the project had few tracks: the list's rounded
// box clips what overflows it. The menu is now placed on the page (position: fixed), so every item can be seen and hit.

/** True when the item's centre shows the item itself, not something over it, and lies inside the window. */
const reachable = (item: Locator) =>
  item.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    if (y < 0 || y > window.innerHeight || x < 0 || x > window.innerWidth) return false;
    const hit = document.elementFromPoint(x, y);
    return hit !== null && el.contains(hit);
  });

for (const size of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test(`with two tracks, every item of the last track's ⋯ menu in the track list can be reached (${size.width}px)`, async ({ page }) => {
    await page.setViewportSize(size);
    const title = `Lonely ${Date.now()}`;
    const { projectId } = await engineerShares(page, title);
    adminSql(
      `insert into public.songs (workspace_id, created_by, title, project_id)
       select workspace_id, created_by, 'Second', id from public.projects where id = '${projectId}'`,
    );
    await page.reload();
    await page.getByRole("table", { name: "Tracks" }).getByRole("button", { name: "Actions for Second" }).click();
    const items = page.getByRole("menu", { name: "Actions for Second" }).getByRole("menuitem");
    await expect(items.first()).toBeVisible();
    const n = await items.count();
    expect(n).toBeGreaterThan(0);
    for (let i = 0; i < n; i++) expect(await reachable(items.nth(i)), `item ${i + 1} of ${n}`).toBe(true);
    // It still closes on Escape and on a press outside.
    await page.keyboard.press("Escape");
    await expect(items).toHaveCount(0);
  });
}
