import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { PROJECT_URL } from "./projects";
import { clientPage, engineerShares } from "./share";
import { DEV } from "./users";

// Bug #324: iOS Safari zooms the page into a text field under 16px when it gets focus, so opening Edit details (whose
// showModal() focuses Title) cut off the modal's right side. Chromium doesn't zoom, so this checks the cause: on a touch
// screen every editable text field is at least 16px. Runs in the "phone" project (iPhone 13 profile).

/** Font sizes under 16px of the page's visible, editable text fields (empty when none would zoom). */
async function zoomingFields(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input, textarea, select")]
      .filter((el) => {
        if (el.getClientRects().length === 0) return false; // hidden
        if (el instanceof HTMLSelectElement) return true;
        if (el.readOnly) return false; // iOS doesn't zoom a field it won't type into
        return !(el instanceof HTMLInputElement) || !["checkbox", "radio", "range", "file", "hidden"].includes(el.type);
      })
      .map((el) => ({ field: el.getAttribute("aria-label") ?? el.id ?? el.name, size: getComputedStyle(el).fontSize }))
      .filter(({ size }) => parseFloat(size) < 16),
  );
}

test("on a phone, no text field is small enough for iOS to zoom into, and Edit details fits the screen", async ({ page, browser }) => {
  expect(await page.evaluate(() => matchMedia("(hover: none) and (pointer: coarse)").matches)).toBe(true);

  // The engineer's forms: sign in, new project, add track (via engineerShares), profile.
  await page.goto("/login");
  expect(await zoomingFields(page)).toEqual([]);
  await signIn(page, DEV);
  await page.goto("/projects/new");
  await expect(page.getByLabel("Title", { exact: true })).toBeVisible();
  expect(await zoomingFields(page)).toEqual([]);
  await page.goto("/profile");
  expect(await zoomingFields(page)).toEqual([]);

  const title = `Zoom ${Date.now()}`;
  const { sharePath } = await engineerShares(page, title);
  expect(await zoomingFields(page)).toEqual([]); // the project page: comment composer

  // Edit details: Title has focus as it opens (kept for keyboards and screen readers), at 16px, and the modal fits.
  await page.goto(new URL(page.url()).pathname);
  await expect(page).toHaveURL(PROJECT_URL);
  await page.getByRole("button", { name: "Edit details" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit details" });
  await expect(dialog.getByLabel("Title")).toBeFocused();
  expect(await zoomingFields(page)).toEqual([]);
  const box = (await dialog.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await dialog.getByRole("button", { name: "Cancel" }).click();

  // The other dialogs with fields.
  await page.getByRole("button", { name: "Record client review…" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(await zoomingFields(page)).toEqual([]);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Delete project…" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(await zoomingFields(page)).toEqual([]);
  await page.keyboard.press("Escape");

  // The client's review page: comment composer and the note to the studio.
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client.getByLabel("Comment", { exact: true })).toBeVisible();
  expect(await zoomingFields(client)).toEqual([]);
  await ctx.close();
});
