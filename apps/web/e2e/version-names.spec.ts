import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { clientPage, engineerShares, wav } from "./share";
import { adminSql, captureAction, expectOriginRefused, replayAction } from "./tamper";
import { DEV2 } from "./users";
import { trackIdOf, uploadNextVersion } from "./projects";

// Version names (#131, ADR 0016, approved mockup): a version is named from its file at upload ("client mix.wav" →
// "client mix"), renamed in Manage versions (held until Save), and the client sees the name only, never the file name.
// The tamper test replays the saveVersions Server Action; pgTAP proves the policy and the column grant.

const versionRegion = (page: Page) => page.getByRole("region", { name: "Mix" });
const picker = (page: Page) => page.getByRole("button", { name: /^Mix version/ });
const dialog = (page: Page) => page.getByRole("dialog");
const nameField = (page: Page, n: number) => dialog(page).getByRole("textbox", { name: `Name of v${n}` });
const nameOf = (trackId: string, n: number) =>
  adminSql(`select name from public.versions where track_id = '${trackId}' and version_number = ${n}`).trim();

async function openManage(page: Page, title: string) {
  await versionRegion(page).getByRole("button", { name: `Actions for ${title}` }).click();
  await page.getByRole("menuitem", { name: "Manage versions…" }).click();
  await expect(dialog(page).getByRole("heading", { name: `Versions of ${title}` })).toBeVisible();
}

test("a version is named from its file, renamed in Manage versions, and the client sees the name only", async ({ page, browser }) => {
  const title = `Named ${Date.now()}`;
  const { trackUrl, sharePath } = await engineerShares(page, title);
  const trackId = trackIdOf(trackUrl);
  await uploadNextVersion(page, 2, { name: "Night Drive_v2_FINAL.wav", mimeType: "audio/wav", buffer: wav(4) });
  await expect(versionRegion(page)).toContainText("Night Drive_v2_FINAL", { timeout: 30_000 });
  // Named after its file, so the details line doesn't repeat the file name (#405).
  await expect(versionRegion(page).getByTestId("version-file")).toHaveCount(0);
  expect(nameOf(trackId, 1)).toBe("client mix");
  expect(nameOf(trackId, 2)).toBe("Night Drive_v2_FINAL");
  // The studio's picker shows the name, and no file line while it says the same words (#700).
  await expect(picker(page)).toHaveAccessibleName(/^Mix version: v2 Night Drive_v2_FINAL Current/);
  await picker(page).click();
  await expect(page.getByRole("option", { name: /^v2 \(current\), Night Drive_v2_FINAL, (?!Night)/ })).toBeVisible();
  await page.keyboard.press("Escape");

  // Rename v2; Cancel drops it.
  await openManage(page, title);
  await expect(nameField(page, 2)).toHaveValue("Night Drive_v2_FINAL");
  await expect(dialog(page)).toContainText("Night Drive_v2_FINAL.wav");
  await nameField(page, 2).fill("Vocal up 1 dB");
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  await expect(dialog(page)).toBeHidden();
  expect(nameOf(trackId, 2)).toBe("Night Drive_v2_FINAL");

  // An empty name can't be saved; a padded one is trimmed.
  await openManage(page, title);
  await expect(nameField(page, 2)).toHaveValue("Night Drive_v2_FINAL");
  await nameField(page, 2).fill("   ");
  await expect(dialog(page)).toContainText("A version needs a name.");
  await dialog(page).getByRole("button", { name: "Save" }).click();
  await expect(dialog(page)).toContainText("Fix the highlighted name first.");
  await nameField(page, 2).fill("  Vocal up 1 dB  ");
  await nameField(page, 1).fill("Rough");
  await nameField(page, 1).press("Enter"); // Enter saves too
  await expect(dialog(page)).toBeHidden();
  await expect.poll(() => nameOf(trackId, 2)).toBe("Vocal up 1 dB");
  expect(nameOf(trackId, 1)).toBe("Rough");
  await expect(picker(page)).toHaveAccessibleName(/^Mix version: v2 Vocal up 1 dB Current/);
  await expect(versionRegion(page)).toContainText("Vocal up 1 dB");
  // Renamed, so the details line names its file (#405).
  await expect(versionRegion(page).getByTestId("version-file")).toHaveText("Night Drive_v2_FINAL.wav");
  // And so does the picker, small under the name (#700).
  await picker(page).click();
  await expect(page.getByRole("option", { name: /^v2 \(current\), Vocal up 1 dB, Night Drive_v2_FINAL\.wav, / })).toBeVisible();
  await page.keyboard.press("Escape");

  // The client sees the names and never a file name.
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);
  await expect(picker(client)).toHaveAccessibleName(/^Mix version: v2 Vocal up 1 dB Current/);
  await picker(client).click();
  await expect(client.getByRole("option", { name: /^v1, Rough, / })).toBeVisible();
  await client.keyboard.press("Escape");
  // Not in the page or its data either (the audio URL's storage key is a generated id, not the file name).
  const html = await client.content();
  expect(html).not.toContain("client mix.wav");
  expect(html).not.toContain("Night Drive_v2_FINAL");
  expect(html).not.toContain("original_filename");
  await ctx.close();
});

test("a client, another studio, a cross-origin request and a bad name can't rename a version", async ({ page, browser }) => {
  const title = `Keep my name ${Date.now()}`;
  const { trackUrl, sharePath } = await engineerShares(page, title);
  const trackId = trackIdOf(trackUrl);
  await uploadNextVersion(page, 2, { name: "second.wav", mimeType: "audio/wav", buffer: wav(4) }); // Manage versions needs two
  await expect(versionRegion(page)).toContainText("second", { timeout: 30_000 });
  const versionId = adminSql(`select id from public.versions where track_id = '${trackId}' and version_number = 1`).trim();
  // The owner's Save, captured (never sent), to replay with other sessions and names.
  await openManage(page, title);
  await nameField(page, 1).fill("captured, never sent");
  const save = await captureAction(page, () => dialog(page).getByRole("button", { name: "Save" }).click());
  await page.reload();
  const rename = async (p: Page, name: unknown) => {
    const r = (await replayAction(p.request, save, [{ trackId, names: [{ versionId, name }] }])) as { ok: boolean; error?: string };
    return r.ok ? "ok" : r.error;
  };

  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);
  // A client can't reach the action: Next serves it only on the studio's project page, which sends a client to /login,
  // and their own page doesn't use it. RLS refuses them too (pgTAP).
  await expect(rename(client, "Client was here")).rejects.toThrow();

  const { ctx: ctx2, page: other } = await clientPage(browser);
  await signIn(other, DEV2);
  expect(await rename(other, "Other studio")).toBe("This version isn't yours to rename, or it was deleted.");

  await expectOriginRefused(page.request, save, [{ trackId, names: [{ versionId, name: "Cross origin" }] }]);
  expect(await rename(page, "   ")).toBe("A version needs a name.");
  expect(await rename(page, "x".repeat(201))).toBe("Keep the name to 200 characters.");
  expect(await rename(page, 42)).toBe("Invalid request.");
  expect(nameOf(trackId, 1)).toBe("client mix");

  // The owner's same call works (so the refusals above weren't the request's fault).
  expect(await rename(page, "Owner's name")).toBe("ok");
  expect(nameOf(trackId, 1)).toBe("Owner's name");
  await ctx.close();
  await ctx2.close();
});
