import { expect, test } from "@playwright/test";
import { engineerShares } from "./share";

// The "N comments ↓" link in one column (#471): below 1280 px the Comments card is under the player and the sheet, so
// the line above the player ends with a link to it, with the This version count. Runs in the "phone" project.

test("the link counts this version's comments, follows a new one, and jumps to the Comments card", async ({ page, browser }) => {
  const { trackUrl, sharePath } = await engineerShares(page, `Link ${Date.now()}`);
  await page.goto(trackUrl);
  const link = page.getByTestId("comments-link");
  await expect(link).toHaveText("No comments yet");
  await expect(link.getByRole("link")).toHaveCount(0);

  const composer = page.getByLabel("Comment", { exact: true });
  await composer.focus();
  await expect(page.getByTestId("draft-time")).toBeVisible();
  const name = page.getByLabel("Your name");
  if (await name.isVisible()) await name.fill("R.G.");
  await composer.fill("Kick is a touch loud");
  await page.getByRole("button", { name: "Post comment" }).click();
  // The player reports the new count: no reload.
  await expect(link.getByRole("link", { name: "1 comment" })).toBeVisible();

  const comments = page.getByRole("region", { name: "Comments" });
  await page.evaluate(() => window.scrollTo(0, 0));
  await link.getByRole("link").click();
  // The page scrolls down to the card (as far as it can: a single's page is short).
  await expect(page).toHaveURL(/#comments$/);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await expect(comments).toBeInViewport();

  // The client's page has it too.
  const ctx = await browser.newContext({ viewport: page.viewportSize(), isMobile: true, hasTouch: true });
  const client = await ctx.newPage();
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);
  await expect(client.getByTestId("comments-link").getByRole("link", { name: "1 comment" })).toBeVisible();
  await ctx.close();
});
