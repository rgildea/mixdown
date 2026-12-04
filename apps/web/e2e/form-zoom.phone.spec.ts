import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { PROJECT_URL, projectMenu, uploadNextVersion } from "./projects";
import { clientPage, engineerShares, wav } from "./share";
import { DEV } from "./users";

// Bug #324: iOS Safari zooms the page into a text field under 16px when it gets focus, so opening Edit details (whose
// showModal() focuses Title) cut off the modal's right side. Chromium doesn't zoom, so this checks the cause: on a touch
// screen every editable text field is at least 16px. Runs in the "phone" project (iPhone 13 profile).

/** Font sizes under 16px of the page's visible, editable text fields (empty when none would zoom). */
async function zoomingFields(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input, textarea, select")]
      .filter((el) => {
        if (el.getClientRects().length === 0) return false; // hidden
        if (el instanceof HTMLSelectElement) return true;
        if (el.readOnly) return false; // iOS doesn't zoom a field it won't type into
        return !(el instanceof HTMLInputElement) || !["checkbox", "radio", "range", "file", "hidden"].includes(el.type);
      })
      .map((el) => ({ field: el.getAttribute("aria-label") ?? el.id ?? el.name, size: getComputedStyle(el).fontSize }))
      .filter(({ size }) => parseFloat(size) < 16),
  );
}

test("on a phone, no text field is small enough for iOS to zoom into, and Edit details fits the screen", async ({ page, browser }) => {
  test.slow(); // two uploads, two browsers
  expect(await page.evaluate(() => matchMedia("(any-pointer: coarse)").matches)).toBe(true);

  // The engineer's forms: sign in, new project, add track (via engineerShares), profile.
  await page.goto("/login");
  expect(await zoomingFields(page)).toEqual([]);
  await signIn(page, DEV);
  await page.goto("/projects/new");
  await expect(page.getByLabel("Title", { exact: true })).toBeVisible();
  expect(await zoomingFields(page)).toEqual([]);
  await page.goto("/profile");
  expect(await zoomingFields(page)).toEqual([]);

  const title = `Zoom ${Date.now()}`;
  const { sharePath, projectUrl } = await engineerShares(page, title);
  const projectPage = new URL(projectUrl).pathname;
  await page.goto(`${projectPage}/tracks/new`);
  await expect(page.getByLabel("Title")).toBeVisible();
  expect(await zoomingFields(page)).toEqual([]); // Add track

  // Edit details: Title has focus as it opens (kept for keyboards and screen readers), at 16px, and the modal fits.
  await page.goto(projectPage);
  await expect(page).toHaveURL(PROJECT_URL);
  expect(await zoomingFields(page)).toEqual([]); // the project page: comment composer
  await projectMenu(page, "Edit details…");
  const dialog = page.getByRole("dialog", { name: "Edit details" });
  await expect(dialog.getByLabel("Title")).toBeFocused();
  expect(await zoomingFields(page)).toEqual([]);
  const box = (await dialog.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await dialog.getByRole("button", { name: "Cancel" }).click();

  // A second version, so Manage versions has names to edit.
  await uploadNextVersion(page, 2, { name: "second.wav", mimeType: "audio/wav", buffer: wav(4) });
  await expect(page.getByRole("button", { name: /^Mix version/ })).toHaveAccessibleName(/^Mix version: v2\b/, { timeout: 30_000 });

  // The other dialogs with fields. Manage versions' names and the inline rename set their own (smaller) sizes.
  const dialogs: [string, string][] = [
    ["Project actions", "Record client review…"],
    ["Project actions", "Delete project…"],
    [`Actions for ${title}`, "Manage versions…"],
    [`Actions for ${title}`, "Delete track…"],
  ];
  for (const [button, item] of dialogs) {
    await page.getByRole("button", { name: button }).first().click();
    if (item) await page.getByRole("menuitem", { name: item }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    expect(await zoomingFields(page), `${button} ${item}`).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
  }
  await page.getByRole("button", { name: `Rename ${title}` }).first().click();
  await expect(page.getByRole("textbox", { name: "Track name" })).toBeVisible();
  expect(await zoomingFields(page)).toEqual([]);
  await page.keyboard.press("Escape");

  // Editing a comment.
  await page.getByLabel("Comment", { exact: true }).focus();
  await expect(page.getByTestId("draft-time")).toBeVisible();
  const engineerName = page.getByLabel("Your name"); // asked once when the profile has no name
  if (await engineerName.isVisible()) await engineerName.fill("R.G.");
  expect(await zoomingFields(page)).toEqual([]);
  await page.getByLabel("Comment", { exact: true }).fill("Kick too loud");
  await page.getByRole("button", { name: "Post comment" }).click();
  const comment = page.getByRole("region", { name: "Comments" }).getByRole("listitem").filter({ hasText: "Kick too loud" });
  await comment.getByRole("button", { name: "Edit" }).click();
  await expect(page.getByLabel("Comment text")).toBeVisible();
  expect(await zoomingFields(page)).toEqual([]);

  // The client's review page: comment composer with its name field, the note to the studio, the submit dialog's name.
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await client.getByLabel("Comment", { exact: true }).focus();
  await expect(client.getByLabel("Your name")).toBeVisible();
  await expect(client.getByLabel(/Note to the studio/)).toBeVisible();
  expect(await zoomingFields(client)).toEqual([]);
  await client.getByRole("group", { name: /^Your review of / }).getByRole("button", { name: "Approve" }).click();
  await client.getByRole("button", { name: "Submit review" }).click();
  const submit = client.getByRole("dialog", { name: "Submit your review?" });
  await expect(submit.getByLabel("Your name")).toBeVisible();
  expect(await zoomingFields(client)).toEqual([]);
  await ctx.close();
});
