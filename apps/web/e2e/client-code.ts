import { expect, type Locator, type Page } from "@playwright/test";
import { clearSentEmails, messagesTo, newCode } from "./mailpit";
import { clientPage } from "./share";

// Signing in with an emailed code from anywhere it's offered (#434, #1008).

export const newAddress = () => `client-${crypto.randomUUID()}@example.test`;

/** On the address step in `at`: asks for a code, and returns it once the code step shows. */
export async function askForCodeIn(at: Page | Locator, email: string) {
  const seen = new Set((await messagesTo(email)).map((m) => m.ID));
  clearSentEmails();
  await at.getByLabel("Your email").fill(email);
  await at.getByRole("button", { name: "Email me a code" }).click();
  await expect(at.getByRole("heading", { name: "Type the code we sent" })).toBeVisible();
  await expect(at.getByLabel("Code")).toBeFocused();
  return newCode(email, seen);
}

export async function typeCodeIn(at: Page | Locator, code: string) {
  await at.getByLabel("Code").fill(code);
  await at.getByRole("button", { name: "Sign in", exact: true }).click();
}

/** Someone with an account already, made on another device from the link's landing. */
export async function registerElsewhere(browser: Parameters<typeof clientPage>[0], sharePath: string, email: string) {
  const { ctx, page } = await clientPage(browser);
  await page.goto(sharePath);
  await page.getByRole("button", { name: "Sign in or sign up for a free listener account" }).click();
  await typeCodeIn(page, await askForCodeIn(page, email));
  await expect(page.getByRole("banner").getByRole("button", { name: /account/i })).toBeVisible();
  await ctx.close();
}
