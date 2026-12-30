import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { clientPage, openShare, closeShare, createLinkIn } from "./share";
import { adminCreateTrack, adminSql, decodeSession, publicAuth } from "./tamper";
import { DEV, DEV2 } from "./users";

// The studio name clients see (#80, mockup A): the owner sets it on Profile; clients see "From <studio>" above the
// project title, in the browser tab, and on the link's landing page. No name, no line.

const clearStudioName = (email: string) =>
  adminSql(`update public.workspaces w set name = null from public.workspace_members m join auth.users u on u.id = m.user_id
            where m.workspace_id = w.id and u.email = '${email}';`);

async function saveStudioName(page: Page, name: string) {
  await page.goto("/profile");
  // One form with one Save (#700): the display name it needs is saved too.
  const card = page.getByRole("region", { name: "Profile details" });
  await card.getByLabel("Display name").fill("D2");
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
    await expect(card.getByRole("status")).toHaveText("Saved.");
    await page.reload();
    await expect(page.getByLabel("Studio name")).toHaveValue(studio); // trimmed and kept

    const track = await adminCreateTrack(DEV2, title);
    await page.goto(`/projects/${track.project_id}`);
    const panel = await openShare(page);
    await createLinkIn(panel);
    const sharePath = new URL(await panel.getByLabel("Share link").inputValue()).pathname;
    await closeShare(page);

    // The landing page names the studio, and under it the project (#701 C1: this link has no password).
    const { ctx, page: client } = await clientPage(browser);
    await client.goto(sharePath);
    await expect(client.getByRole("heading", { name: `${studio} shared mixes with you` })).toBeVisible();
    await expect(client.getByTestId("shared-project")).toContainText(title);

    await client.getByRole("button", { name: "Listen", exact: true }).click();
    await expect(client).toHaveURL(/\/review\//);
    await expect(client.getByRole("heading", { name: title })).toBeVisible();
    await expect(client.getByText(`From ${studio}`)).toBeVisible();
    await expect(client).toHaveTitle(`${title} · ${studio}`);
    // The approval record names itself first (#686).
    await client.goto(`/review/${track.project_id}/record`);
    await expect(client).toHaveTitle(`Approval record · ${title} · ${studio}`);
    await client.goto(`/review/${track.project_id}`);

    // An engineer of another studio who is also this project's client: its studio pages are a plain 404, with no
    // project name in the tab (#686), though they can read the project through the link.
    const guestCtx = await browser.newContext();
    const guest = await guestCtx.newPage();
    await signIn(guest, DEV);
    await guest.goto(sharePath);
    await guest.getByRole("button", { name: "Listen", exact: true }).click();
    await expect(guest).toHaveTitle(`${title} · ${studio}`);
    await guest.goto(`/projects/${track.project_id}/record`);
    await expect(guest.getByRole("heading", { name: "Project not found" })).toBeVisible();
    await expect(guest).toHaveTitle("Mixdown");
    await guestCtx.close();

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
    await expect(cleared.getByRole("status")).toHaveText("Saved.");
    await client.reload();
    await expect(client.getByRole("heading", { name: title })).toBeVisible();
    await expect(client.getByText(/^From /)).toHaveCount(0);
    await expect(client).toHaveTitle(`${title} · Mixdown`);
    await client.goto(`/review/${track.project_id}/record`);
    await expect(client).toHaveTitle(`Approval record · ${title} · Mixdown`);
    // Back on the link, a returning client is welcomed back (#619), with no studio line.
    await client.goto(sharePath);
    await expect(client.getByRole("heading", { name: /^Welcome back to / })).toBeVisible();
    await expect(client.getByText(/^From /)).toHaveCount(0);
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
