import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { projectMenu } from "./projects";
import { clientPage, engineerShares } from "./share";
import { adminSql, captureAction, expectOriginRefused, replayAction } from "./tamper";
import { DEV2 } from "./users";

// Archive and unarchive a project (#136, ADR 0016): engineer-side only. An archived project leaves the Projects list
// for "Archived (n)", its page shows a banner with Unarchive, and the client's link keeps working. The refused test
// replays the setArchived Server Action (ADR 0022).

const projectRow = (page: Page, title: string) => page.getByRole("table", { name: "Projects" }).getByRole("row", { name: title });
const archivedRow = (page: Page, title: string) =>
  page.getByRole("table", { name: "Archived projects" }).getByRole("row", { name: title });
const archivedAt = (projectId: string) =>
  adminSql(`select coalesce(archived_at::text, 'null') from public.projects where id = '${projectId}'`).trim();

test("the engineer archives a project: it leaves the list, the client's link still works, and Unarchive brings it back", { tag: "@webkit" }, async ({ page, browser }) => {
  const { projectUrl, projectId, sharePath } = await engineerShares(page, `Archive me ${Date.now()}`);
  await page.goto(projectUrl);
  const title = (await page.getByRole("heading", { level: 1 }).textContent())!;
  await page.goto("/projects");
  await expect(projectRow(page, title)).toBeVisible();

  // Archive, from the ⋯ menu (#462), after a confirm. Cancel changes nothing.
  await page.goto(projectUrl);
  await projectMenu(page, "Archive project…");
  const confirm = page.getByRole("dialog", { name: `Archive ${title}?` });
  await expect(confirm).toContainText("Your client’s link, comments and reviews keep working.");
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toBeHidden();
  // Focus goes back to the ⋯ button, not the top of the page.
  await expect(page.getByRole("button", { name: "Project actions" })).toBeFocused();
  expect(archivedAt(projectId)).toBe("null");
  await projectMenu(page, "Archive project…");
  await confirm.getByRole("button", { name: "Archive" }).click();
  await expect(confirm).toBeHidden();
  const banner = page.getByRole("region", { name: "Archived", exact: true });
  await expect(banner).toContainText("Hidden from your Projects list. C.S.’s link still works.");
  // Once archived, the menu has no Archive: Unarchive is on the banner.
  await page.getByRole("button", { name: "Project actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Delete project…" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Archive project…" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  // The page still works in full: the player and the Share button are there.
  await expect(page.getByRole("region", { name: "Mix" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Share, link on" })).toBeVisible();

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
  await client.getByRole("button", { name: "Listen", exact: true }).click();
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
  await projectMenu(page, "Archive project…");
  await page.getByRole("dialog", { name: `Archive ${title}?` }).getByRole("button", { name: "Archive" }).click();
  await page.getByRole("region", { name: "Archived", exact: true }).getByRole("button", { name: "Unarchive" }).click();
  await expect(page.getByRole("region", { name: "Archived", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Project actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Archive project…" })).toBeVisible();
  await page.keyboard.press("Escape");
  expect(archivedAt(projectId)).toBe("null");
});

test("a client, another studio and a cross-origin request can't archive a project", async ({ page, browser }) => {
  const { projectId, projectUrl, sharePath } = await engineerShares(page, `Keep me listed ${Date.now()}`);
  // The owner's Archive, captured (never sent), to replay with other sessions and arguments.
  await page.goto(projectUrl);
  await projectMenu(page, "Archive project…");
  const call = await captureAction(page, () => page.getByRole("dialog", { name: /^Archive / }).getByRole("button", { name: "Archive" }).click());
  const put = async (p: Page, archived: unknown) => {
    const r = (await replayAction(p.request, call, [{ projectId, archived }])) as { ok: boolean; error?: string };
    return r.ok ? "ok" : r.error;
  };

  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);
  // A client can't reach the action: only studio pages use project-actions.ts, and the proxy sends a client
  // from them to /login (posted to their own review page, Next answers `{}`). This proves the proxy; the database's refusal is in pgTAP.
  await expect(put(client, true)).rejects.toThrow();

  const { ctx: ctx2, page: other } = await clientPage(browser);
  await signIn(other, DEV2);
  expect(await put(other, true)).toBe("You can't change this project.");

  await expectOriginRefused(page.request, call, [{ projectId, archived: true }]);
  expect(await put(page, "yes")).toBe("Invalid request.");
  expect(archivedAt(projectId)).toBe("null");

  // The owner can (the same call, so the refusals above weren't the request's fault).
  expect(await put(page, true)).toBe("ok");
  expect(archivedAt(projectId)).not.toBe("null");
  await ctx.close();
  await ctx2.close();
});
