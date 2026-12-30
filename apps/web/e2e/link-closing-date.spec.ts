import { expect, test, type Page } from "@playwright/test";
import { clientPage, closeShare, engineerShares, openShare } from "./share";
import { decodeSession, expectFailedSaveKeepsFocus, expectFailedSaveRefocuses, publicAuth } from "./tamper";
import { dayValue } from "../src/lib/link-rules";

// A review link's closing date (#608, ADR 0028, flow review #538). The studio sets it in Share; the client sees "Open
// until" on the review page; after it the link closes for everyone, the client already in too, with its own page; the
// studio sees it closed and reopens the same link by clearing the date. The database refuses a past date from the raw
// API (tamper test); time passing is a date a few seconds ahead, set through the same API.

/** PATCHes the project's active link as the signed-in studio member, straight to PostgREST. */
async function patchLink(page: Page, projectId: string, body: Record<string, unknown>) {
  const token = decodeSession(await page.context().cookies())?.access_token;
  expect(token).toBeTruthy();
  const { auth, anon } = publicAuth();
  const rest = auth.replace(/\/auth\/v1$/, "/rest/v1");
  return fetch(`${rest}/share_links?project_id=eq.${projectId}&revoked_at=is.null`, {
    method: "PATCH",
    headers: { apikey: anon, Authorization: `Bearer ${token}`, "content-type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify(body),
  });
}

test("the studio closes the link on a date; the client sees it coming, then a closed page; clearing reopens it", { tag: "@webkit" }, async ({
  page,
  browser,
}) => {
  test.slow(); // two browsers, several page loads and a short wait for the date to pass
  const title = `Closing ${Date.now()}`;
  const { projectUrl, projectId, sharePath } = await engineerShares(page, title);
  await page.goto(projectUrl);

  // Set a date three days ahead: the row says when, after a reload too.
  const ahead = new Date();
  ahead.setDate(ahead.getDate() + 3);
  let dialog = await openShare(page);
  const closes = dialog.getByTestId("link-closes");
  await expect(closes).toContainText("Never");
  await closes.getByRole("button", { name: "Set a closing date" }).click();
  await closes.getByLabel("Closes").fill(dayValue(ahead));
  // A failed save puts focus back in the date field, described by the error (#752).
  await expectFailedSaveRefocuses(page, closes.getByLabel("Closes"), () => closes.getByRole("button", { name: "Save date" }).click());
  await closes.getByRole("button", { name: "Save date" }).click();
  await expect(dialog.getByTestId("link-closes-value")).toContainText("End of");
  await page.reload();
  dialog = await openShare(page);
  await expect(dialog.getByTestId("link-closes-value")).toContainText("End of");
  await closeShare(page);

  // The client sees the date under the title.
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);
  const reviewUrl = client.url();
  await expect(client.getByTestId("open-until")).toContainText("Open until");

  // Tamper: the raw API can't backdate the link to close it now (ADR 0028 point 2).
  const past = await patchLink(page, projectId, { expires_at: new Date(Date.now() - 60_000).toISOString() });
  expect(past.status).toBe(400);
  expect(((await past.json()) as { code: string }).code).toBe("22023");

  // Let the date pass: a few seconds ahead, then wait.
  const soon = await patchLink(page, projectId, { expires_at: new Date(Date.now() + 3_000).toISOString() });
  expect(soon.ok).toBe(true);
  await page.waitForTimeout(3_500);

  // The client already in is sent from the review page to the link's closed page; a new visitor sees it too.
  await client.goto(reviewUrl);
  await expect(client).toHaveURL(new RegExp(`${sharePath}$`));
  await expect(client.getByRole("heading", { name: /^This link closed on/ })).toBeVisible();
  await expect(client.getByText("The studio set it to close then.")).toBeVisible();
  const { ctx: ctx2, page: stranger } = await clientPage(browser);
  await stranger.goto(sharePath);
  await expect(stranger.getByRole("heading", { name: /^This link closed on/ })).toBeVisible();
  await expect(stranger.getByRole("button", { name: "Listen", exact: true })).toHaveCount(0);

  // The studio: no green dot, the dialog says it closed; Clear reopens the same link.
  await page.reload();
  await expect(page.getByTestId("share-dot")).toHaveCount(0);
  dialog = await openShare(page);
  await expect(dialog.getByTestId("link-closed")).toContainText("Closed on");
  await expect(dialog.getByTestId("link-closes-value")).toContainText("Closed");
  // Still the project's link: Done, no Create link (that would make nothing and rewrite the access answers).
  await expect(dialog.getByRole("button", { name: "Create link" })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Done" })).toBeVisible();
  // A failed Clear leaves focus on it; once it works, focus goes to the row's Set a date (#759).
  const clear = dialog.getByTestId("link-closes").getByRole("button", { name: "Clear the closing date" });
  await expectFailedSaveKeepsFocus(page, clear);
  await clear.click();
  await expect(dialog.getByTestId("link-closes")).toContainText("Never");
  await expect(dialog.getByRole("button", { name: "Set a closing date" })).toBeFocused();
  await expect(dialog.getByTestId("link-closed")).toHaveCount(0);
  await closeShare(page);
  await expect(page.getByTestId("share-dot")).toHaveCount(1);

  await client.goto(reviewUrl);
  await expect(client.getByRole("heading", { name: title })).toBeVisible();
  await expect(client.getByTestId("open-until")).toHaveCount(0);
  await ctx.close();
  await ctx2.close();
});
