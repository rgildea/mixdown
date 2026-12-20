import { expect, test } from "@playwright/test";
import { signIn } from "./mailpit";
import { clientPage, engineerShares } from "./share";
import { DEV } from "./users";

// The public home page (#378): a visitor sees what Mixdown is and Sign in; a signed-in engineer gets Your projects.

test("a signed-out visitor sees what Mixdown is and signs in from the home page", async ({ page }) => {
  await page.goto("/");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("Mix review and approval, by link.");
  await expect(main).toContainText("Private beta · invite only");
  await expect(page.locator("body")).not.toContainText(/Week|Sprint|Hello, universe/);
  await expect(main.getByRole("link", { name: "Your projects" })).toHaveCount(0);

  await main.getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL("/login");
});

test("a signed-in engineer reaches their projects from the home page", async ({ page }) => {
  await signIn(page, DEV);
  await page.goto("/");
  const main = page.getByRole("main");
  await expect(main.getByRole("link", { name: "Sign in" })).toHaveCount(0);
  await main.getByRole("link", { name: "Your projects" }).click();
  await expect(page).toHaveURL("/projects");
});

test("a review-link client on the home page gets the signed-out page, not Your projects or Sign out", async ({ page, browser }) => {
  const { sharePath } = await engineerShares(page, `Home client ${Date.now()}`);
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/review\//); // signed in anonymously now

  await client.goto("/");
  const main = client.getByRole("main");
  await expect(main.getByRole("link", { name: "Sign in" })).toBeVisible();
  await expect(main.getByRole("link", { name: "Your projects" })).toHaveCount(0);
  await expect(client.getByRole("button", { name: "Sign out" })).toHaveCount(0);
  await ctx.close();
});
