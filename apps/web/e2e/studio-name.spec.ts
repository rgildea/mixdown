import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { clientPage, openShare, closeShare } from "./share";
import { adminCreateTrack, adminSql, decodeSession, publicAuth } from "./tamper";
import { DEV2 } from "./users";

// The studio name clients see (#80, mockup A): the owner sets it on Profile; clients see "From <studio>" above the
// project title, in the browser tab, and on the link's landing page. No name, no line.

const clearStudioName = (email: string) =>
  adminSql(`update public.workspaces w set name = null from public.workspace_members m join auth.users u on u.id = m.user_id
            where m.workspace_id = w.id and u.email = '${email}';`);

async function saveStudioName(page: Page, name: string) {
  await page.goto("/profile");
  const card = page.getByRole("region", { name: "Studio" });
  await card.getByLabel("Studio name").fill(name);
  await card.getByRole("button", { name: "Save" }).click();
  return card;
}

test("the owner names the studio, and clients see it on the link and the review page", async ({ page, browser }) => {
  const studio = `Northside ${Date.now() % 100000}`;
  const title = `Studio name ${Date.now()}`;
  await signIn(page, DEV2);
  try {
    const card = await saveStudioName(page, `  ${studio}  `);
    await expect(card.getByRole("status")).toHaveText("Saved. Clients see it on their next visit.");
    await page.reload();
    await expect(page.getByLabel("Studio name")).toHaveValue(studio); // trimmed and kept

    const track = await adminCreateTrack(DEV2, title);
    await page.goto(`/projects/${track.project_id}`);
    const panel = await openShare(page);
    await panel.getByRole("button", { name: "Create share link" }).click();
    const sharePath = new URL(await panel.getByLabel("Share link").inputValue()).pathname;
    await closeShare(page);

    // The landing page names the studio, never the project (decided on #80).
    const { ctx, page: client } = await clientPage(browser);
    await client.goto(sharePath);
    await expect(client.getByRole("heading", { name: `${studio} shared mixes with you` })).toBeVisible();
    await expect(client.getByText(title)).toHaveCount(0);

    await client.getByRole("button", { name: "Listen" }).click();
    await expect(client).toHaveURL(/\/review\//);
    await expect(client.getByRole("heading", { name: title })).toBeVisible();
    await expect(client.getByText(`From ${studio}`)).toBeVisible();
    await expect(client).toHaveTitle(`${title} · ${studio}`);

    // The raw API: the client can't rename the studio, and still can't read the workspaces table.
    const token = decodeSession(await ctx.cookies())?.access_token;
    expect(token).toBeTruthy();
    const { auth, anon } = publicAuth();
    const rest = auth.replace(/\/auth\/v1$/, "/rest/v1");
    const headers = { apikey: anon, Authorization: `Bearer ${token}`, "content-type": "application/json" };
    const patch = await fetch(`${rest}/workspaces?id=not.is.null`, {
      method: "PATCH",
      headers: { ...headers, Prefer: "return=representation" },
      body: JSON.stringify({ name: "Hijacked" }),
    });
    expect(await patch.json()).toEqual([]);
    expect(await (await fetch(`${rest}/workspaces?select=id,name`, { headers })).json()).toEqual([]);
    await client.reload();
    await expect(client.getByText(`From ${studio}`)).toBeVisible();

    // Cleared: no line, the tab and the landing page as before.
    const cleared = await saveStudioName(page, "");
    await expect(cleared.getByRole("status")).toHaveText("Saved. Clients see no studio name.");
    await client.reload();
    await expect(client.getByRole("heading", { name: title })).toBeVisible();
    await expect(client.getByText(/^From /)).toHaveCount(0);
    await expect(client).toHaveTitle("Mixdown");
    await client.goto(sharePath);
    await expect(client.getByRole("heading", { name: "Mixes have been shared with you" })).toBeVisible();
    await ctx.close();
  } finally {
    clearStudioName(DEV2); // other tests in this worker expect an unnamed studio
  }
});

test("an unnamed studio shows clients no studio line", async ({ page }) => {
  // A new studio starts unnamed (#80: the old generated name came from the email). The studio's own preview of the
  // review page is what a client sees.
  const track = await adminCreateTrack(DEV2, `Unnamed ${Date.now()}`);
  await signIn(page, DEV2);
  await page.goto("/profile");
  await expect(page.getByLabel("Studio name")).toHaveValue("");
  await page.goto(`/review/${track.project_id}`);
  await expect(page.getByRole("heading", { name: /^Unnamed / })).toBeVisible();
  await expect(page.getByText(/^From /)).toHaveCount(0);
});
