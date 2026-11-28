import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { clientPage, engineerShares } from "./share";
import { adminProjectSongs, adminSql } from "./tamper";
import { DEV2 } from "./users";

// Reorder the tracks of a project (#261, ADR 0016): a drag handle on every row (no mode), a drop saves the whole order
// at once, the numbers follow, and Undo puts it back. The keyboard picks up with Space, moves with the arrows and drops
// with Space. Clients see the new order. The refused test calls the Route Handler directly.

const sheet = (page: Page) => page.getByRole("table", { name: "Tracks" });
/** Track titles as the sheet lists them, top to bottom. */
const order = (page: Page) =>
  sheet(page)
    .locator("tbody > tr")
    .evaluateAll((rows) => rows.map((r) => r.getAttribute("aria-label")).filter((l) => l && !l.startsWith("Change requests on ")));
const dbOrder = async (projectId: string) => (await adminProjectSongs(projectId)).map((s) => s.title);

/** A project with tracks Opener (with a mix and a share link), Middle and Closer (no mix yet). */
async function threeTracks(page: Page) {
  const shared = await engineerShares(page, "Opener");
  for (const title of ["Middle", "Closer"]) {
    adminSql(
      `insert into public.songs (workspace_id, created_by, title, project_id)
       select workspace_id, created_by, '${title}', id from public.projects where id = '${shared.projectId}'`,
    );
  }
  await page.reload();
  await expect.poll(() => order(page)).toEqual(["Opener", "Middle", "Closer"]);
  return shared;
}

test("the engineer drags a track to a new place, undoes it, and moves one with the keyboard; the client sees the order", async ({ page, browser }) => {
  const { projectId, sharePath } = await threeTracks(page);

  // Drag Closer by its handle to above Opener.
  const handle = page.getByRole("button", { name: "Move Closer" });
  const from = (await handle.boundingBox())!;
  const firstRow = (await sheet(page).getByRole("row", { name: "Opener" }).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, firstRow.y + 6, { steps: 8 });
  await page.mouse.up();

  const notice = page.getByRole("status").filter({ hasText: "Your client sees the new order." });
  await expect(notice).toHaveText(/Moved Closer to 01\. Your client sees the new order\./);
  await expect.poll(() => order(page)).toEqual(["Closer", "Opener", "Middle"]);
  await expect(sheet(page).getByRole("row", { name: "Closer" })).toContainText("Moved from 03");
  await expect(sheet(page).getByRole("row", { name: "Middle" })).toContainText("03");
  await expect.poll(() => dbOrder(projectId)).toEqual(["Closer", "Opener", "Middle"]);

  // Undo puts it back. The refreshed page is held back for a moment: until it lands the handles stay busy and ignore
  // a move, so the next one always starts from the saved order.
  await page.route(
    (url) => url.pathname.startsWith("/projects/"),
    async (route) => {
      if (route.request().headers()["rsc"] === "1") await new Promise((r) => setTimeout(r, 1500));
      await route.fallback();
    },
  );
  // Wait for the save's own response, so only the held-back refresh can be keeping the handles busy.
  const put = page.waitForResponse((r) => r.url().includes(`/api/projects/${projectId}/order`) && r.request().method() === "PUT");
  await notice.getByRole("button", { name: "Undo" }).click();
  await put;
  const middle = page.getByRole("button", { name: "Move Middle" });
  await expect(middle).toHaveAttribute("aria-disabled", "true");
  await middle.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Space");
  await expect(middle).not.toHaveAttribute("aria-disabled", "true");
  await page.unrouteAll();
  await expect.poll(() => order(page)).toEqual(["Opener", "Middle", "Closer"]);
  expect(await dbOrder(projectId)).toEqual(["Opener", "Middle", "Closer"]);

  // Keyboard: Space picks Opener up, two arrows down, Space drops it last; Escape on another cancels.
  await page.getByRole("button", { name: "Move Middle" }).focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Move Opener" }).focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");
  await expect.poll(() => dbOrder(projectId)).toEqual(["Middle", "Closer", "Opener"]);
  await expect(page.getByRole("button", { name: "Move Opener" })).toBeFocused();

  // After a reload the order holds, and the client's review link lists the same order.
  await page.reload();
  await expect.poll(() => order(page)).toEqual(["Middle", "Closer", "Opener"]);
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/review\//);
  await expect.poll(() => order(client)).toEqual(["Middle", "Closer", "Opener"]);
  await expect(client.getByRole("button", { name: /^Move / })).toHaveCount(0);
  await ctx.close();
});

test("a client, another studio, a cross-origin request and a stale list can't reorder", async ({ page, browser }) => {
  const { projectId, sharePath } = await threeTracks(page);
  const ids = (await adminProjectSongs(projectId)).map((s) => s.id);
  const reversed = [...ids].reverse();
  const put = (p: Page, songIds: string[]) =>
    p.evaluate(
      async ({ id, songIds }) =>
        (
          await fetch(`/api/projects/${id}/order`, {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ songIds }),
          })
        ).status,
      { id: projectId, songIds },
    );

  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/review\//);
  expect(await put(client, reversed)).toBe(403);

  const { ctx: ctx2, page: other } = await clientPage(browser);
  await signIn(other, DEV2);
  expect(await put(other, reversed)).toBe(403);

  const res = await page.request.put(`/api/projects/${projectId}/order`, {
    headers: { origin: "https://evil.example", "content-type": "application/json" },
    data: { songIds: reversed },
  });
  expect(res.status()).toBe(403);
  // A list missing a track (a page loaded before a track was added) is refused.
  expect(await put(page, reversed.slice(1))).toBe(409);
  expect(await dbOrder(projectId)).toEqual(["Opener", "Middle", "Closer"]);

  // The owner's same call works (so the refusals above weren't the request's fault).
  expect(await put(page, reversed)).toBe(200);
  expect(await dbOrder(projectId)).toEqual(["Closer", "Middle", "Opener"]);
  await ctx.close();
  await ctx2.close();
});
