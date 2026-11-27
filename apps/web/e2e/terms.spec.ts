import { expect, test, type Page } from "@playwright/test";
import { clientPage, engineerShares } from "./share";

// The beta Terms and privacy page (#222): public, versioned, and linked from where people sign in or open a link.

const termsLink = (page: Page, name: string | RegExp) => page.getByRole("link", { name });

async function followsToTerms(page: Page, name: string | RegExp) {
  await termsLink(page, name).click();
  await expect(page).toHaveURL(/\/terms$/);
  await expect(page.getByRole("heading", { level: 1, name: "Terms and privacy" })).toBeVisible();
}

test("/terms loads signed out, with a version and a last-updated date", async ({ page }) => {
  const res = await page.goto("/terms");
  expect(res?.status()).toBe(200);
  await expect(page).toHaveURL(/\/terms$/); // not redirected to sign-in
  await expect(page.getByRole("heading", { level: 1, name: "Terms and privacy" })).toBeVisible();
  await expect(page.getByText(/^Version beta-\d+$/)).toBeVisible();
  await expect(page.getByText(/^Last updated \d{1,2} \w+ \d{4}$/)).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Terms" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Privacy" })).toBeVisible();
});

test("the share page and the sign-in page link to the terms", async ({ page }) => {
  // A well-formed token: the landing page reads nothing for a signed-out visitor, so it needn't exist.
  await page.goto(`/s/${"a".repeat(32)}`);
  await expect(page.getByText("By listening you agree to the")).toBeVisible();
  await followsToTerms(page, "beta terms and privacy notice");

  await page.goto("/login");
  await expect(page.getByText("By signing in you agree to the")).toBeVisible();
  await followsToTerms(page, "beta terms and privacy notice");
});

test("the client's review page has a terms footer", async ({ page, browser }) => {
  const { sharePath } = await engineerShares(page, `Terms footer ${Date.now()}`);
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/review\//);
  await followsToTerms(client, "Terms and privacy");
  await ctx.close();
});
