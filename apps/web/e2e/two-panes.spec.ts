import { expect, test } from "@playwright/test";
import { engineerShares } from "./share";

// Two panes from 1280 px (#471, spike #399 A): desktop E2E runs at 1280 × 720, so the Comments card sits to the right
// of the player, at its top, and the one-column "N comments ↓" link is hidden.

test("at 1280 px the Comments card is beside the player and the comments link is hidden", async ({ page }) => {
  const { trackUrl } = await engineerShares(page, `Panes ${Date.now()}`);
  await page.goto(trackUrl);
  const mix = (await page.getByRole("region", { name: "Mix" }).boundingBox())!;
  const comments = (await page.getByRole("region", { name: "Comments" }).boundingBox())!;
  expect(comments.x).toBeGreaterThanOrEqual(mix.x + mix.width);
  expect(Math.abs(comments.y - mix.y)).toBeLessThan(2);
  await expect(page.getByTestId("comments-link")).toBeHidden();
});
