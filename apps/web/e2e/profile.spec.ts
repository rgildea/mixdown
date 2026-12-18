import { expect, test } from "@playwright/test";
import { signIn } from "./mailpit";
import { DEV2 } from "./users";

// Engineer profile (ADR 0011, #70): the display name clients see on the engineer's comments.

test("an engineer sets their display name on the profile page", async ({ page }) => {
  await signIn(page, DEV2);
  await page.getByRole("link", { name: "Profile" }).click();
  await expect(page).toHaveURL(/\/profile$/);
  await expect(page.getByRole("heading", { name: "Profile" })).toBeVisible();

  const card = page.getByRole("region", { name: "Profile details" }); // with the studio name, one Save (#700)
  const name = `D2 ${Date.now() % 100000}`;
  const field = page.getByLabel("Display name");
  await field.fill(`  ${name}  `);
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByRole("status")).toHaveText("Saved.");

  await page.reload();
  await expect(page.getByLabel("Display name")).toHaveValue(name); // trimmed and kept
  // The owner's studio name sits in the same form, with no Save of its own (#700).
  await expect(card.getByLabel("Studio name")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save" })).toHaveCount(1);

  // An empty name is refused (the browser's `required` aside, the server checks too).
  await page.getByLabel("Display name").evaluate((el: HTMLInputElement) => el.removeAttribute("required"));
  await page.getByLabel("Display name").fill("   ");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Enter the name clients will see.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Display name")).toHaveValue(name);
});

test("signed-out visitors are sent to log in", async ({ page }) => {
  await page.goto("/profile");
  await expect(page).toHaveURL(/\/login/);
});
