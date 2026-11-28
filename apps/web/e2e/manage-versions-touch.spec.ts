import { devices, expect, test } from "@playwright/test";
import { engineerShares, wav } from "./share";
import { uploadNextVersion } from "./projects";

// Bug #280: on a phone, the version picker's "Manage versions…" closed the picker and the dialog never opened. Safari
// (every iPhone browser) doesn't focus a button you tap: focus goes to the body, so the picker's list lost focus, its
// blur closed the menu, and the button was gone before its click. Chromium does focus a tapped button, so this test
// makes it behave like Safari: a press on a button that its page didn't keep focus for sends focus to the body.

const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices["iPhone 13"];
test.use({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.addEventListener("mousedown", (e) => {
      if (e.defaultPrevented || !(e.target as Element | null)?.closest?.("button")) return;
      e.preventDefault();
      (document.activeElement as HTMLElement | null)?.blur();
    });
  });
});

test("on a phone, Manage versions… opens the dialog from the picker and from the track's menu", async ({ page }) => {
  const title = `Tap manage ${Date.now()}`;
  await engineerShares(page, title);
  await uploadNextVersion(page, 2, { name: "second.wav", mimeType: "audio/wav", buffer: wav(4) });
  const picker = page.getByRole("button", { name: /^Mix version/ });
  await expect(picker).toHaveAccessibleName(/^Mix version: v2\b/, { timeout: 30_000 });
  await picker.tap();
  await expect(page.getByRole("option")).toHaveCount(2);
  await page.getByRole("button", { name: "Manage versions…" }).tap();
  const heading = page.getByRole("dialog").getByRole("heading", { name: `Versions of ${title}` });
  await expect(heading).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).tap();
  await expect(heading).toBeHidden();

  await page.getByRole("region", { name: "Mix" }).getByRole("button", { name: `Actions for ${title}` }).tap();
  await page.getByRole("menuitem", { name: "Manage versions…" }).tap();
  await expect(heading).toBeVisible();
});
