import { expect, test } from "@playwright/test";
import { signIn } from "./mailpit";

// Engineer profile (ADR 0011, #70): the display name clients see on the engineer's comments.
const DEV2 = "dev2@example.test"; // not used by the comment tests, so renaming it here can't break them

test("an engineer sets their display name on the profile page", async ({ page }) => {
  await signIn(page, DEV2);
  await page.getByRole("link", { name: "Profile" }).click();
  await expect(page).toHaveURL(/\/profile$/);
  await expect(page.getByRole("heading", { name: "Profile" })).toBeVisible();

  const name = `D2 ${Date.now() % 100000}`;
  const field = page.getByLabel("Display name");
  await field.fill(`  ${name}  `);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toHaveText("Saved.");

  await page.reload();
  await expect(page.getByLabel("Display name")).toHaveValue(name); // trimmed and kept

  // An empty name is refused (the browser's `required` aside, the server checks too).
  await page.getByLabel("Display name").evaluate((el: HTMLInputElement) => el.removeAttribute("required"));
  await page.getByLabel("Display name").fill("   ");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Enter the name clients will see.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Display name")).toHaveValue(name);
});

test("signed-out visitors are sent to log in", async ({ page }) => {
  await page.goto("/profile");
  await expect(page).toHaveURL(/\/login/);
});
