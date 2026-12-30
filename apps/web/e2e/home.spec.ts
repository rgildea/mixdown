import { expect, test } from "@playwright/test";
import { signIn } from "./mailpit";
import { clientPage, engineerShares } from "./share";
import { DEV } from "./users";

// The public home page (#378, #846): a visitor sees what Mixdown is and Sign in; a signed-in engineer gets Your projects.

test("a signed-out visitor sees what Mixdown is and signs in from the home page", async ({ page }) => {
  await page.goto("/");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1 })).toHaveText("Know when the mix is done.");
  await expect(page.getByRole("banner")).toContainText("Private beta, invite only");
  await expect(main.getByRole("heading", { name: "3 of 4 approved. 1 needs changes." })).toBeVisible();
  await expect(main.getByRole("listitem").filter({ hasText: "Slow Motor" }).first()).toContainText("Changes requested");
  await expect(page.locator("body")).not.toContainText(/Week|Sprint|Hello, universe/);
  await expect(main.getByRole("link", { name: "Your projects" })).toHaveCount(0);

  await main.getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL("/login");
});

test("the home page's photo loads, and nothing scrolls sideways on a 320 px phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/");
  await expect
    .poll(() => page.getByTestId("home-photo").evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth))
    .toBeGreaterThan(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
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
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//); // signed in anonymously now

  await client.goto("/");
  const main = client.getByRole("main");
  await expect(main.getByRole("link", { name: "Sign in" })).toBeVisible();
  await expect(main.getByRole("link", { name: "Your projects" })).toHaveCount(0);
  await expect(client.getByRole("button", { name: "Sign out" })).toHaveCount(0);
  await ctx.close();
});
