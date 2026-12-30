import { expect, test, type Page } from "@playwright/test";
import { clientPage, createLinkIn, engineerShares, openShare, revokeProjectLink } from "./share";
import { adminSql, decodeSession, localAdmin } from "./tamper";

// Whether a client has opened the review link (#727, ADR 0033): the header's stage line, what counts as an opening, and that
// a client can't read it. Who may write it, and closed or locked links: share_link_opens.test.sql.

const line = (page: Page) => page.getByTestId("stage-line");
const opened = (page: Page) =>
  page.waitForResponse((r) => r.request().method() === "POST" && /\/api\/review\/[^/]+\/opened$/.test(r.url()));

test("the header says Not opened yet until a client's review page shows, then Opened", async ({ page, browser }) => {
  const { projectUrl, projectId, sharePath } = await engineerShares(page, `Opened ${Date.now()}`);
  await expect(line(page)).toContainText("Not opened yet. Shared ");

  // The studio's own look at the client's page isn't an opening.
  await page.goto(`/review/${projectId}`);
  await expect(page.getByText("The studio can see when this link was opened and what was played.")).toBeVisible();
  await page.waitForLoadState("networkidle");

  // Nor is the landing page, before Listen.
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await expect(client.getByRole("button", { name: "Listen", exact: true })).toBeVisible();
  await page.goto(projectUrl);
  await expect(line(page)).toContainText("Not opened yet. Shared ");

  const first = opened(client);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  expect((await first).status()).toBe(204);
  await expect(client.getByText("The studio can see when this link was opened and what was played.")).toBeVisible();
  await page.reload();
  await expect(line(page)).toContainText(/Client’s turn\. Opened (just now|1 min ago)\./);

  // A return visit, straight to the review page, moves the time.
  adminSql(`
    update public.share_link_opens o set first_opened_at = now() - interval '3 hours', last_opened_at = now() - interval '3 hours'
    from public.share_links l where l.id = o.share_link_id and l.project_id = '${projectId}';`);
  await page.reload();
  await expect(line(page)).toContainText("Opened 3 h ago.");
  const again = opened(client);
  await client.reload();
  expect((await again).status()).toBe(204);
  await page.reload();
  await expect(line(page)).toContainText(/Client’s turn\. Opened (just now|1 min ago)\./);

  // Tamper: with the client's own session, the raw API shows no opening.
  const { url, anon } = localAdmin();
  const token = decodeSession(await ctx.cookies())!.access_token;
  const read = await fetch(`${url}/rest/v1/share_link_opens?select=*`, { headers: { apikey: anon, Authorization: `Bearer ${token}` } });
  expect(read.status).toBe(200);
  expect(await read.json()).toEqual([]);

  // Revoked: back to Draft. A new link starts again.
  await revokeProjectLink(page, projectUrl);
  await expect(line(page)).toHaveText("DraftYour turn: share it with your client.");
  await createLinkIn(await openShare(page));
  await expect(line(page)).toContainText("Not opened yet. Shared ");
  await ctx.close();
});
