import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { clientPage, engineerShares, wav } from "./share";
import { adminSql, captureAction, expectOriginRefused, replayAction } from "./tamper";
import { DEV2 } from "./users";
import { trackIdOf, uploadNextVersion } from "./projects";
import { moveCancelled, pickedUp } from "./reorder";

// Reorder versions and make one current from Manage versions (#248, ADR 0016, approved mockup): drag a handle (or
// Space / arrows / Space), press a star; nothing changes until Save, Cancel drops it. The picker lists the saved order
// top first, for the client too; a new upload lands on top. The tamper test replays the saveVersions Server Action.

const versionRegion = (page: Page) => page.getByRole("region", { name: "Mix" });
const picker = (page: Page) => page.getByRole("button", { name: /^Mix version/ });
const dialog = (page: Page) => page.getByRole("dialog");
const row = (page: Page, n: number) => dialog(page).getByRole("listitem", { name: `v${n}`, exact: true });
const rows = async (page: Page) =>
  (await dialog(page).getByRole("listitem").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")))) as string[];
/** The picker's options, top first, as version labels. */
async function pickerList(page: Page) {
  await picker(page).click();
  const names = await page.getByRole("option").allTextContents();
  await page.keyboard.press("Escape");
  return names.map((n) => /^v\d+/.exec(n)?.[0]);
}
/** The track's versions top first, read as admin. */
const dbOrder = (trackId: string) =>
  adminSql(`select 'v' || version_number from public.versions where track_id = '${trackId}' order by position desc`)
    .split("\n")
    .filter(Boolean);
const currentOf = (trackId: string) =>
  adminSql(`select 'v' || v.version_number from public.tracks s join public.versions v on v.id = s.current_version_id where s.id = '${trackId}'`).trim();

async function uploadVersion(page: Page, n: number) {
  await uploadNextVersion(page, n, { name: `mix v${n}.wav`, mimeType: "audio/wav", buffer: wav(3 + n) });
  await expect(versionRegion(page)).toContainText(`mix v${n}`, { timeout: 30_000 });
}

async function threeVersions(page: Page, title: string) {
  const { trackUrl, sharePath } = await engineerShares(page, title);
  await uploadVersion(page, 2);
  await uploadVersion(page, 3);
  return { trackId: trackIdOf(trackUrl), sharePath };
}

async function openManage(page: Page, title: string) {
  await versionRegion(page).getByRole("button", { name: `Actions for ${title}` }).click();
  await page.getByRole("menuitem", { name: "Manage versions…" }).click();
  await expect(dialog(page).getByRole("heading", { name: `Versions of ${title}` })).toBeVisible();
}

async function dragAbove(page: Page, n: number, target: number) {
  const from = (await row(page, n).getByRole("button", { name: `Move v${n}` }).boundingBox())!;
  const to = (await row(page, target).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, to.y + 6, { steps: 8 });
  await page.mouse.up();
  // The lifted row settles into place for 200ms; until it's gone it covers the rows under it (and their buttons).
  await expect(page.locator("[data-lifted]")).toHaveCount(0);
}

test("the engineer reorders versions and stars one current; Cancel drops it, Save keeps it, for the client too", { tag: "@webkit" }, async ({ page, browser }) => {
  const title = `Reorder versions ${Date.now()}`;
  const { trackId, sharePath } = await threeVersions(page, title);
  expect(await pickerList(page)).toEqual(["v3", "v2", "v1"]);

  // Cancel drops a drag and a star.
  await openManage(page, title);
  expect(await rows(page)).toEqual(["v3", "v2", "v1"]);
  await expect(row(page, 3).getByRole("button", { name: "v3 is current" })).toHaveAttribute("aria-pressed", "true");
  await dragAbove(page, 1, 3);
  await expect.poll(() => rows(page)).toEqual(["v1", "v3", "v2"]);
  await row(page, 2).getByRole("button", { name: "Make v2 current" }).click();
  await expect(row(page, 2)).toContainText("Current");
  await expect(row(page, 2)).toContainText("Was v3");
  await expect(dialog(page)).toContainText("On Save, v2 becomes current: your client's link opens it, and approvals count for it.");
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  expect(dbOrder(trackId)).toEqual(["v3", "v2", "v1"]);
  await openManage(page, title);
  expect(await rows(page)).toEqual(["v3", "v2", "v1"]);
  await expect(row(page, 3)).toContainText("Current");

  // Drag v1 to the top, move v2 above v3 from the keyboard (Escape on another first cancels only that move), star v2.
  await dragAbove(page, 1, 3);
  // Each step is read out (and waited for: the next key acts on the moved row).
  const said = (text: string) => expect(dialog(page).getByText(text, { exact: true })).toBeAttached();
  // An arrow pressed before the row is lifted and the arrows work is ignored, so wait for that after Space.
  const lifted = async (text: string) => {
    await expect(page.locator("[data-lifted]")).toHaveCount(1);
    await pickedUp(page, text);
  };
  await row(page, 3).getByRole("button", { name: "Move v3" }).focus();
  await page.keyboard.press("Space");
  await lifted("v3: 2 of 3.");
  await page.keyboard.press("ArrowUp");
  await said("v3: 1 of 3.");
  await page.keyboard.press("Escape");
  await moveCancelled(page, row(page, 3).getByRole("button", { name: "Move v3" }), "v3 stays where it was.");
  await expect(dialog(page)).toBeVisible();
  expect(await rows(page)).toEqual(["v1", "v3", "v2"]);
  await row(page, 2).getByRole("button", { name: "Move v2" }).focus();
  await page.keyboard.press("Space");
  await lifted("v2: 3 of 3.");
  await page.keyboard.press("ArrowUp");
  await said("v2: 2 of 3.");
  await page.keyboard.press("Space");
  await expect.poll(() => rows(page)).toEqual(["v1", "v2", "v3"]);
  await expect(row(page, 2).getByRole("button", { name: "Move v2" })).toBeFocused();
  expect(dbOrder(trackId)).toEqual(["v3", "v2", "v1"]); // nothing saved yet
  await row(page, 2).getByRole("button", { name: "Make v2 current" }).click();
  await dialog(page).getByRole("button", { name: "Save" }).click();
  await expect(dialog(page)).toBeHidden();

  await expect.poll(() => dbOrder(trackId)).toEqual(["v1", "v2", "v3"]);
  expect(currentOf(trackId)).toBe("v2");
  // The player hears about it without a reload (v3, still playing, loses its Current tag); after one, the picker
  // opens on v2 and lists the saved order.
  await expect(picker(page)).toHaveAccessibleName(/^Mix version: v3\b/);
  await expect(picker(page)).not.toHaveAccessibleName(/Current/);
  await page.reload();
  await expect(picker(page)).toHaveAccessibleName(/^Mix version: v2\b.*Current/);
  expect(await pickerList(page)).toEqual(["v1", "v2", "v3"]);

  // The client sees the same order and opens v2.
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);
  await expect(picker(client)).toHaveAccessibleName(/^Mix version: v2\b/);
  expect(await pickerList(client)).toEqual(["v1", "v2", "v3"]);
  await ctx.close();

  // A new upload lands on top and becomes current; the numbers stay as uploaded.
  await uploadVersion(page, 4);
  await expect.poll(() => dbOrder(trackId)).toEqual(["v4", "v1", "v2", "v3"]);
  expect(currentOf(trackId)).toBe("v4");
});

test("Move up and Move down in a version row's ⋯ menu move it one place, by click only; Save keeps it (#699)", { tag: "@webkit" }, async ({ page }) => {
  const title = `Move versions ${Date.now()}`;
  const { trackId } = await threeVersions(page, title);
  await openManage(page, title);
  expect(await rows(page)).toEqual(["v3", "v2", "v1"]);
  const menu = (n: number) => row(page, n).getByRole("button", { name: `Actions for v${n}` });
  const items = () => page.getByRole("menuitem", { name: /^Move (up|down)$/ });

  // The top row has no Move up, the bottom one no Move down.
  await menu(3).click();
  await expect(items()).toHaveText(["Move down"]);
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeVisible(); // Escape closed only the menu
  await menu(1).click();
  await expect(items()).toHaveText(["Move up"]);
  await page.getByRole("menuitem", { name: "Move up" }).click();
  await expect.poll(() => rows(page)).toEqual(["v3", "v1", "v2"]);
  // Announced as a keyboard drop is, and focus stays on the moved row's ⋯.
  await expect(dialog(page).getByText("Moved v1 to 2 of 3. Save to keep it.", { exact: true })).toBeAttached();
  await expect(menu(1)).toBeFocused();
  await menu(1).click();
  await expect(items()).toHaveText(["Move up", "Move down"]);
  await page.getByRole("menuitem", { name: "Move up" }).click();
  await expect.poll(() => rows(page)).toEqual(["v1", "v3", "v2"]);
  await expect(menu(1)).toBeFocused();
  expect(dbOrder(trackId)).toEqual(["v3", "v2", "v1"]); // nothing saved yet

  await dialog(page).getByRole("button", { name: "Save" }).click();
  await expect(dialog(page)).toBeHidden();
  await expect.poll(() => dbOrder(trackId)).toEqual(["v1", "v3", "v2"]);
});

test("a client, another studio, a cross-origin request and a stale list can't reorder versions", async ({ page, browser }) => {
  const title = `Keep my order ${Date.now()}`;
  const { trackId, sharePath } = await threeVersions(page, title);
  const ids = adminSql(`select id from public.versions where track_id = '${trackId}' order by position desc`)
    .split("\n")
    .filter(Boolean);
  const reversed = [...ids].reverse();
  // The owner's Save, captured (never sent), to replay with other sessions and lists.
  await openManage(page, title);
  await dragAbove(page, 1, 3);
  const save = await captureAction(page, () => dialog(page).getByRole("button", { name: "Save" }).click());
  await page.reload();
  const put = async (p: Page, versionIds: string[]) => {
    const r = (await replayAction(p.request, save, [{ trackId, versionIds }])) as { ok: boolean; error?: string };
    return r.ok ? "ok" : r.error;
  };

  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);
  // A client can't reach the action: Next serves it only on the studio's project page, which sends a client to /login,
  // and their own page doesn't use it. reorder_versions refuses them too (pgTAP).
  await expect(put(client, reversed)).rejects.toThrow();

  const { ctx: ctx2, page: other } = await clientPage(browser);
  await signIn(other, DEV2);
  expect(await put(other, reversed)).toBe("You can't reorder this track's versions.");

  await expectOriginRefused(page.request, save, [{ trackId, versionIds: reversed }]);
  // A list missing a version (a dialog opened before an upload) is refused.
  expect(await put(page, reversed.slice(1))).toBe("The version list changed. Reload and try again.");
  expect(await put(page, ["nope"])).toBe("Invalid request.");
  expect(dbOrder(trackId)).toEqual(["v3", "v2", "v1"]);

  // The owner's same call works (so the refusals above weren't the request's fault).
  expect(await put(page, reversed)).toBe("ok");
  expect(dbOrder(trackId)).toEqual(["v1", "v2", "v3"]);
  await ctx.close();
  await ctx2.close();
});

test("the player's Current tag follows Manage versions, even back to the version the page loaded with", async ({ page }) => {
  const title = `Current back ${Date.now()}`;
  const { trackId } = await threeVersions(page, title);
  await page.reload(); // the page loads with v3 current
  // Make v2 current in the player (no reload), then star v3 again in the dialog.
  await picker(page).click();
  await page.getByRole("option", { name: /^v2/ }).click();
  await versionRegion(page).getByRole("button", { name: "Make v2 current" }).click();
  await expect(picker(page)).toHaveAccessibleName(/^Mix version: v2\b.*Current/);
  await openManage(page, title);
  await expect(row(page, 2)).toContainText("Current");
  await row(page, 3).getByRole("button", { name: "Make v3 current" }).click();
  await dialog(page).getByRole("button", { name: "Save" }).click();
  await expect(dialog(page)).toBeHidden();
  await expect.poll(() => currentOf(trackId)).toBe("v3");
  // v2 is still on screen, no longer current, and the player offers to make it current again.
  await expect(picker(page)).toHaveAccessibleName(/^Mix version: v2\b/);
  await expect(picker(page)).not.toHaveAccessibleName(/Current/);
  await expect(versionRegion(page).getByRole("button", { name: "Make v2 current" })).toBeVisible();
});
