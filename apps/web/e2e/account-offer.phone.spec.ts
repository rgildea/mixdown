import { devices, expect, test } from "@playwright/test";
import { askForCodeIn, newAddress, typeCodeIn } from "./client-code";
import { sharedAlbum } from "./returning-client";
import { sessionUserId } from "./tamper";

// Signing in from the name field on a phone (#1008). The rest is in account-offer.spec.ts.

test("on a phone the dialog fits, has a way back, and keeps the comment", { tag: "@webkit" }, async ({ page, browser }) => {
  test.slow();
  const { ctx, client } = await sharedAlbum(page, browser, devices["iPhone 13"]);
  const guest = await sessionUserId(ctx);
  const text = client.getByLabel("Comment", { exact: true });
  await text.fill("Snare up a touch");
  await client.getByLabel("Your name").fill("J.M.");
  const signIn = client.getByRole("form", { name: "New comment" }).getByRole("button", { name: "Sign in" });
  await signIn.tap();
  const dialog = client.getByRole("dialog");
  await expect(dialog.getByLabel("Your email")).toBeFocused();
  await dialog.getByRole("button", { name: "Back to your comment" }).tap();
  await expect(dialog).toHaveCount(0);

  await signIn.tap();
  const code = await askForCodeIn(dialog, newAddress());
  await expect(dialog.getByRole("button", { name: "Sign in", exact: true })).toBeInViewport({ ratio: 1 });
  expect(await client.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await typeCodeIn(dialog, code);
  await expect(dialog).toHaveCount(0);
  await expect(text).toBeFocused();
  await expect(text).toHaveValue("Snare up a touch");
  await expect(client.getByLabel("Your name")).toHaveValue("J.M.");
  await client.getByRole("button", { name: "Post comment" }).tap();
  await expect(client.getByRole("region", { name: "Comments" })).toContainText("Snare up a touch");
  expect(await sessionUserId(ctx)).toBe(guest);
  await ctx.close();
});
