import { expect, test, type Browser, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { signIn } from "./mailpit";
import { CLIENT_MIX, clientPage, engineerShares } from "./share";
import { adminSql, sessionRpc, sessionUserId } from "./tamper";
import { DEV2 } from "./users";

// The client's Files card on the review link (#359, ADR 0025, mockup approved in PR #545): nothing before release; the
// released files, each downloading exactly what was released under its file name and logged; "Ready once paid" with no
// downloads; one line once withdrawn. The player's Download of a delivered version goes through the same check and log. The refusals' edge cases are pgTAP's (client_delivery.test.sql); here, one tamper
// test that the route itself refuses an unpaid delivery and another studio, whatever the page shows, and that only the
// studio can mark it paid (#94), which unlocks it until marked unpaid again.

const files = (page: Page) => page.getByRole("region", { name: "Files" });

async function clientOpens(browser: Browser, sharePath: string) {
  const { ctx, page } = await clientPage(browser);
  await page.goto(sharePath);
  await page.getByRole("button", { name: "Listen" }).click();
  await expect(page).toHaveURL(/\/review\//);
  return { ctx, client: page };
}

/** The studio releases the project's files from the release page (#103), with the payment choice given. */
async function release(page: Page, projectUrl: string, payment: RegExp) {
  await page.goto(`${projectUrl}/delivery`);
  await page.getByRole("radio", { name: payment }).check();
  await page.getByRole("button", { name: /^Release (files|to )/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Delivery" })).toBeVisible();
}

const clientUser = async (p: Page) => (await sessionUserId(p.context()))!;
const downloads = (projectId: string) => adminSql(`select count(*) from public.delivery_downloads where project_id = '${projectId}'`);

test("a client sees nothing before release, downloads a released file, and sees it withdrawn (#359)", async ({ page, browser }) => {
  test.slow(); // two sessions and several page loads
  const { sharePath, projectUrl, projectId } = await engineerShares(page, `Files ${Date.now()}`);
  const { ctx, client } = await clientOpens(browser, sharePath);
  await expect(client.getByRole("region", { name: "Mix" })).toBeVisible();
  await expect(files(client)).toHaveCount(0);

  await release(page, projectUrl, /Free download/);
  await client.reload();
  await expect(files(client)).toContainText("Released");
  await expect(files(client)).toContainText("1 file");
  const button = files(client).getByRole("button", { name: `Download ${CLIENT_MIX.name}` });
  const saved = client.waitForEvent("download");
  await button.click();
  const file = await saved;
  expect(file.suggestedFilename()).toBe(CLIENT_MIX.name);
  expect((await readFile((await file.path())!)).equals(CLIENT_MIX.buffer)).toBe(true); // byte for byte
  expect(downloads(projectId)).toBe("1");
  // The player's Download of the same (delivered, current) version goes through the delivery too. The client's second
  // save within a minute adds no row (one per user and file a minute)…
  const mix = client.getByRole("region", { name: "Mix" });
  const again = client.waitForEvent("download");
  await mix.getByTestId("download").click();
  expect((await again).suggestedFilename()).toBe(CLIENT_MIX.name);
  expect(downloads(projectId)).toBe("1");
  // …so the studio's own player download proves the version route logs: a new row, under the member.
  const versionId = await mix.getAttribute("data-version-id");
  expect((await page.request.get(`/api/versions/${versionId}/download`)).status()).toBe(200);
  expect(downloads(projectId)).toBe("2");
  expect(adminSql(`select count(*) from public.delivery_downloads where project_id = '${projectId}' and user_id <> '${await clientUser(client)}'`)).toBe("1");

  await page.getByRole("button", { name: "Withdraw…" }).click();
  await page.getByRole("dialog", { name: /Withdraw the delivery/ }).getByRole("button", { name: "Withdraw delivery" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Release files" })).toBeVisible();
  await client.reload();
  await expect(files(client)).toContainText("withdrew the files on");
  await expect(files(client).getByRole("button")).toHaveCount(0);
  await ctx.close();
});

test("tamper: the route refuses a file until the studio marks it paid, and to another studio (#359, #94)", async ({ page, browser }) => {
  const { sharePath, projectUrl, projectId } = await engineerShares(page, `Files paid ${Date.now()}`);
  await release(page, projectUrl, /Require payment/);
  const { ctx, client } = await clientOpens(browser, sharePath);
  // The page lists the files with a lock and no Download…
  await expect(files(client)).toContainText("Ready once paid");
  await expect(files(client).getByRole("img", { name: "Locked until paid" })).toHaveCount(1);
  await expect(files(client).getByRole("button")).toHaveCount(0);

  // …and the route refuses the file anyway, logging nothing.
  const item = adminSql(
    `select i.id from public.delivery_items i join public.deliveries d on d.id = i.delivery_id
     where d.project_id = '${projectId}' and d.withdrawn_at is null and d.replaced_by is null`,
  );
  const url = `/api/deliveries/items/${item}/download`;
  const unpaid = await client.request.get(url);
  expect(unpaid.status()).toBe(409);
  expect(await unpaid.json()).toEqual({ error: "These files unlock once the studio marks your payment as received." });
  // The player's Download of the delivered (current) version is held the same way (ADR 0025).
  const versionId = await client.getByRole("region", { name: "Mix" }).getAttribute("data-version-id");
  const viaPlayer = await client.request.get(`/api/versions/${versionId}/download`);
  expect(viaPlayer.status()).toBe(409);
  expect(await viaPlayer.json()).toEqual({ error: "These files unlock once the studio marks your payment as received." });
  const other = await browser.newPage();
  await signIn(other, DEV2);
  expect((await other.request.get(url)).status()).toBe(404);
  expect(downloads(projectId)).toBe("0");

  // The client can't mark it paid themselves through the raw API (#94): only a studio member can.
  const deliveryId = adminSql(`select id from public.deliveries where project_id = '${projectId}' and withdrawn_at is null and replaced_by is null`);
  const self = await sessionRpc(await client.context().cookies(), "mark_delivery_paid", { p_delivery_id: deliveryId, p_paid: true });
  expect(self.body?.code).toBe("42501");
  expect(adminSql(`select paid_at is null from public.deliveries where id = '${deliveryId}'`)).toBe("t");

  // Positive control: the studio marks it paid (#94), and the same request signs, and is logged.
  await page.goto(projectUrl);
  await page.getByRole("link", { name: "Waiting for payment, open the delivery" }).click();
  await page.getByTestId("delivery-payment").getByRole("button", { name: "Mark as paid" }).click();
  await expect(page.getByTestId("delivery-payment")).toContainText("Marked paid");
  await client.reload();
  await expect(files(client)).not.toContainText("Ready once paid");
  await expect(files(client).getByRole("button", { name: `Download ${CLIENT_MIX.name}` })).toBeVisible();
  const paid = await client.request.get(url);
  expect(paid.status()).toBe(200);
  expect((await paid.json()).url).toMatch(/^http:\/\/127\.0\.0\.1:55340\//);
  expect((await other.request.get(url)).status()).toBe(404);
  expect(downloads(projectId)).toBe("1");
  expect((await client.request.get(`/api/versions/${versionId}/download`)).status()).toBe(200);

  // Marked unpaid again: locked again.
  await page.getByRole("button", { name: "Mark as unpaid…" }).click();
  await page.getByRole("dialog", { name: /as unpaid\?/ }).getByRole("button", { name: "Mark as unpaid" }).click();
  await expect(page.getByTestId("delivery-payment")).toContainText("Waiting for payment");
  expect((await client.request.get(url)).status()).toBe(409);
  expect(adminSql(`select string_agg(paid::text, ',' order by marked_at) from public.delivery_payments where delivery_id = '${deliveryId}'`)).toBe("true,false");
  await other.close();
  await ctx.close();
});
