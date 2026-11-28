import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { clientPage, engineerShares } from "./share";
import { adminSql } from "./tamper";
import { DEV2 } from "./users";

// Archive and unarchive a project (#136, ADR 0016): engineer-side only. An archived project leaves the Projects list
// for "Archived (n)", its page shows a banner with Unarchive, and the client's link keeps working. The refused test
// calls the Route Handler directly.

const projectRow = (page: Page, title: string) => page.getByRole("table", { name: "Projects" }).getByRole("row", { name: title });
const archivedRow = (page: Page, title: string) =>
  page.getByRole("table", { name: "Archived projects" }).getByRole("row", { name: title });
const archivedAt = (projectId: string) =>
  adminSql(`select coalesce(archived_at::text, 'null') from public.projects where id = '${projectId}'`).trim();

test("the engineer archives a project: it leaves the list, the client's link still works, and Unarchive brings it back", async ({ page, browser }) => {
  const { projectUrl, projectId, sharePath } = await engineerShares(page, `Archive me ${Date.now()}`);
  await page.goto(projectUrl);
  const title = (await page.getByRole("heading", { level: 1 }).textContent())!;
  await page.goto("/projects");
  await expect(projectRow(page, title)).toBeVisible();

  // Archive, from the row above Delete.
  await page.goto(projectUrl);
  const card = page.getByRole("region", { name: "Archive this project" });
  await expect(card).toContainText("Your client’s link, comments and reviews keep working.");
  await card.getByRole("button", { name: "Archive" }).click();
  const banner = page.getByRole("region", { name: "Archived", exact: true });
  await expect(banner).toContainText("Hidden from your Projects list. C.S.’s link still works.");
  await expect(page.getByRole("region", { name: "This project is archived" })).toBeVisible();
  // The page still works in full: the player and the share panel are there.
  await expect(page.getByRole("region", { name: "Mix" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Share with client" })).toBeVisible();

  // It leaves the Projects list for Archived (n).
  await page.goto("/projects");
  await expect(projectRow(page, title)).toHaveCount(0);
  await page.getByRole("link", { name: /^Archived \(\d+\)$/ }).click();
  await expect(page).toHaveURL(/\/projects\/archived$/);
  await expect(page.getByRole("heading", { name: "Archived projects" })).toBeVisible();
  await expect(archivedRow(page, title)).toBeVisible();

  // The client's link keeps working.
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/review\//);
  await expect(client.getByRole("region", { name: "Mix" })).toBeVisible();
  await expect(client.getByText(/Archived/)).toHaveCount(0);
  await ctx.close();

  // Opening it from the archived list, then Unarchive from the list brings it back.
  await archivedRow(page, title).getByRole("link", { name: title }).click();
  await expect(page.getByRole("region", { name: "Archived", exact: true })).toBeVisible();
  await page.goBack();
  await archivedRow(page, title).getByRole("button", { name: `Unarchive ${title}` }).click();
  await expect(archivedRow(page, title)).toHaveCount(0);
  expect(archivedAt(projectId)).toBe("null");
  await page.goto("/projects");
  await expect(projectRow(page, title)).toBeVisible();

  // And the banner's Unarchive works too.
  await page.goto(projectUrl);
  await page.getByRole("region", { name: "Archive this project" }).getByRole("button", { name: "Archive" }).click();
  await page.getByRole("region", { name: "Archived", exact: true }).getByRole("button", { name: "Unarchive" }).click();
  await expect(page.getByRole("region", { name: "Archive this project" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Archived", exact: true })).toHaveCount(0);
  expect(archivedAt(projectId)).toBe("null");
});

test("a client, another studio and a cross-origin request can't archive a project", async ({ page, browser }) => {
  const { projectId, sharePath } = await engineerShares(page, `Keep me listed ${Date.now()}`);
  const put = (p: Page, archived: boolean) =>
    p.evaluate(
      async ({ id, archived }) =>
        (
          await fetch(`/api/projects/${id}/archive`, {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ archived }),
          })
        ).status,
      { id: projectId, archived },
    );

  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/review\//);
  expect(await put(client, true)).toBe(403);

  const { ctx: ctx2, page: other } = await clientPage(browser);
  await signIn(other, DEV2);
  expect(await put(other, true)).toBe(403);

  const res = await page.request.put(`/api/projects/${projectId}/archive`, {
    headers: { origin: "https://evil.example", "content-type": "application/json" },
    data: { archived: true },
  });
  expect(res.status()).toBe(403);
  expect(await put(page, "yes" as unknown as boolean)).toBe(400);
  expect(archivedAt(projectId)).toBe("null");

  // The owner can (the same call, so the refusals above weren't the request's fault).
  expect(await put(page, true)).toBe(200);
  expect(archivedAt(projectId)).not.toBe("null");
  await ctx.close();
  await ctx2.close();
});
