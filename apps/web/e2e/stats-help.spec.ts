import { expect, test } from "@playwright/test";

// The stats help page (#492): public like /terms, one entry per Stats panel figure, the opened entry marked.

test("/help/stats loads signed out and marks the entry opened from the panel", async ({ page }) => {
  const res = await page.goto("/help/stats#true-peak");
  expect(res?.status()).toBe(200);
  await expect(page).toHaveURL(/\/help\/stats#true-peak$/); // not redirected to sign-in
  await expect(page.getByRole("heading", { level: 1, name: "What the stats mean" })).toBeVisible();
  const entry = page.getByRole("region", { name: "True peak dBTP" });
  await expect(entry).toBeInViewport();
  const contents = page.getByRole("navigation", { name: "Contents" });
  await expect(contents.getByRole("link", { name: "True peak" })).toHaveAttribute("aria-current", "location");
  // Picking another entry in the contents moves the mark.
  await contents.getByRole("link", { name: "Dynamic range DR" }).click();
  await expect(page).toHaveURL(/#dr$/);
  await expect(contents.getByRole("link", { name: "Dynamic range DR" })).toHaveAttribute("aria-current", "location");
  await expect(contents.getByRole("link", { name: "True peak" })).not.toHaveAttribute("aria-current");
});

test("a malformed fragment doesn't break the page", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/help/stats#%");
  // The contents still work once hydrated (a throw in render replaced the page with "This page couldn't load").
  const truePeak = page.getByRole("navigation", { name: "Contents" }).getByRole("link", { name: "True peak" });
  await truePeak.click();
  await expect(truePeak).toHaveAttribute("aria-current", "location");
  await expect(page.getByRole("heading", { level: 1, name: "What the stats mean" })).toBeVisible();
  expect(errors).toEqual([]);
});
