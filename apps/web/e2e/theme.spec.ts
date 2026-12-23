import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { DEV } from "./users";
import { clientPage, engineerShares } from "./share";

// The theme switch (#242, design A): Dark by default whatever the device, a menu in every header (Dark, Light,
// System), stored in a cookie the server renders from, so a reload or the next page has no flash.

const DARK_BG = "rgb(20, 19, 17)"; // --background, dark
const LIGHT_BG = "rgb(246, 243, 238)"; // --background, light
const background = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const themeOf = (page: Page) => page.evaluate(() => document.documentElement.dataset.theme);
const switchButton = (page: Page) => page.getByRole("button", { name: "Theme", exact: true });
const item = (page: Page, name: string) => page.getByRole("menuitemradio", { name: new RegExp(`^${name}`) });

test.use({ colorScheme: "light" }); // a device set to light: the site is dark anyway until the person picks

test("dark by default on a light device; Light applies at once and the server renders it after a reload", async ({ page }) => {
  if (Math.random() < 0.25) throw new Error("Flaky on purpose (#914)"); // Temporary: removed before review.
  await signIn(page, DEV);
  await page.goto("/projects");
  expect(await themeOf(page)).toBe("dark");
  expect(await background(page)).toBe(DARK_BG);

  await switchButton(page).click();
  await expect(switchButton(page)).toHaveAttribute("aria-expanded", "true");
  await expect(item(page, "Dark")).toHaveAttribute("aria-checked", "true");
  await expect(item(page, "System")).toContainText("Follows your device");
  await item(page, "Light").click();
  await expect(page.getByRole("menu", { name: "Theme" })).toBeHidden();
  expect(await themeOf(page)).toBe("light");
  expect(await background(page)).toBe(LIGHT_BG);

  // The cookie, and the server's HTML (before any script runs) already in Light.
  const cookie = (await page.context().cookies()).find((c) => c.name === "mixdown-theme");
  expect(cookie?.value).toBe("light");
  const html = await (await page.request.get("/profile")).text();
  expect(html).toMatch(/<html[^>]*data-theme="light"/);
  await page.reload();
  expect(await background(page)).toBe(LIGHT_BG);
  await switchButton(page).click();
  await expect(item(page, "Light")).toHaveAttribute("aria-checked", "true");
});

test("the keyboard opens the menu on the checked item, picks System, and Esc goes back to the button", async ({ page }) => {
  await signIn(page, DEV);
  await page.goto("/profile");
  await switchButton(page).focus();
  await page.keyboard.press("Enter");
  await expect(item(page, "Dark")).toBeFocused();
  await page.keyboard.press("End");
  await expect(item(page, "System")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(switchButton(page)).toBeFocused();
  // System follows the device, both ways, without a reload.
  expect(await themeOf(page)).toBe("system");
  expect(await background(page)).toBe(LIGHT_BG);
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await background(page)).toBe(DARK_BG);

  await page.keyboard.press("ArrowDown");
  await expect(item(page, "System")).toBeFocused();
  await page.keyboard.press("ArrowDown"); // wraps
  await expect(item(page, "Dark")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu", { name: "Theme" })).toBeHidden();
  await expect(switchButton(page)).toBeFocused();
  expect(await themeOf(page)).toBe("system"); // Esc picks nothing
});

test("a client without an account has the switch on the review page, and their choice is their browser's", async ({ page, browser }) => {
  const { sharePath } = await engineerShares(page, `Theme ${Date.now()}`);
  const { ctx, page: client } = await clientPage(browser);
  await client.emulateMedia({ colorScheme: "light" });
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/review\//);
  expect(await background(client)).toBe(DARK_BG);
  await switchButton(client).click();
  await item(client, "Light").click();
  expect(await background(client)).toBe(LIGHT_BG);
  await client.reload();
  expect(await background(client)).toBe(LIGHT_BG);
  // The engineer's browser is untouched.
  await page.reload();
  expect(await themeOf(page)).toBe("dark");
  await ctx.close();
});
