import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { clientPage, engineerShares, wav } from "./share";
import { adminSql } from "./tamper";
import { DEV2 } from "./users";
import { songIdOf, uploadNextVersion } from "./projects";

// Version names (#131, ADR 0016, approved mockup): a version is named from its file at upload ("client mix.wav" →
// "client mix"), renamed in Manage versions (held until Save), and the client sees the name only, never the file name.
// The tamper test calls the Route Handler directly; pgTAP proves the policy and the column grant.

const mixRegion = (page: Page) => page.getByRole("region", { name: "Mix" });
const picker = (page: Page) => page.getByRole("button", { name: /^Mix version/ });
const dialog = (page: Page) => page.getByRole("dialog");
const nameField = (page: Page, n: number) => dialog(page).getByRole("textbox", { name: `Name of v${n}` });
const nameOf = (songId: string, n: number) =>
  adminSql(`select name from public.mix_versions where song_id = '${songId}' and version_number = ${n}`).trim();

async function openManage(page: Page, title: string) {
  await mixRegion(page).getByRole("button", { name: `Actions for ${title}` }).click();
  await page.getByRole("menuitem", { name: "Manage versions…" }).click();
  await expect(dialog(page).getByRole("heading", { name: `Versions of ${title}` })).toBeVisible();
}

test("a version is named from its file, renamed in Manage versions, and the client sees the name only", async ({ page, browser }) => {
  const title = `Named ${Date.now()}`;
  const { songUrl, sharePath } = await engineerShares(page, title);
  const songId = songIdOf(songUrl);
  await uploadNextVersion(page, 2, { name: "Night Drive_v2_FINAL.wav", mimeType: "audio/wav", buffer: wav(4) });
  await expect(mixRegion(page)).toContainText("Night Drive_v2_FINAL.wav", { timeout: 30_000 });
  expect(nameOf(songId, 1)).toBe("client mix");
  expect(nameOf(songId, 2)).toBe("Night Drive_v2_FINAL");
  // The studio's picker shows the name, and the file name small under it.
  await expect(picker(page)).toHaveAccessibleName(/^Mix version: v2 Night Drive_v2_FINAL Current/);
  await picker(page).click();
  await expect(page.getByRole("option", { name: /^v2 \(current\), Night Drive_v2_FINAL, Night Drive_v2_FINAL\.wav, / })).toBeVisible();
  await page.keyboard.press("Escape");

  // Rename v2; Cancel drops it.
  await openManage(page, title);
  await expect(nameField(page, 2)).toHaveValue("Night Drive_v2_FINAL");
  await expect(dialog(page)).toContainText("Night Drive_v2_FINAL.wav");
  await nameField(page, 2).fill("Vocal up 1 dB");
  await dialog(page).getByRole("button", { name: "Cancel" }).click();
  await expect(dialog(page)).toBeHidden();
  expect(nameOf(songId, 2)).toBe("Night Drive_v2_FINAL");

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
  await expect.poll(() => nameOf(songId, 2)).toBe("Vocal up 1 dB");
  expect(nameOf(songId, 1)).toBe("Rough");
  await expect(picker(page)).toHaveAccessibleName(/^Mix version: v2 Vocal up 1 dB Current/);
  await expect(mixRegion(page)).toContainText("Vocal up 1 dB");

  // The client sees the names and never a file name.
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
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
  const { songUrl, sharePath } = await engineerShares(page, title);
  const songId = songIdOf(songUrl);
  const versionId = adminSql(`select id from public.mix_versions where song_id = '${songId}'`).trim();
  const patch = (p: Page, body: unknown) =>
    p.evaluate(
      async ({ id, body }) =>
        (await fetch(`/api/mixes/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }))
          .status,
      { id: versionId, body },
    );

  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/review\//);
  expect(await patch(client, { name: "Client was here" })).toBe(403);

  const { ctx: ctx2, page: other } = await clientPage(browser);
  await signIn(other, DEV2);
  expect(await patch(other, { name: "Other studio" })).toBe(403);

  const res = await page.request.patch(`/api/mixes/${versionId}`, {
    headers: { origin: "https://evil.example", "content-type": "application/json" },
    data: { name: "Cross origin" },
  });
  expect(res.status()).toBe(403);
  expect(await patch(page, { name: "   " })).toBe(400);
  expect(await patch(page, { name: "x".repeat(201) })).toBe(400);
  expect(await patch(page, { name: 42 })).toBe(400);
  expect(nameOf(songId, 1)).toBe("client mix");

  // The owner's same call works (so the refusals above weren't the request's fault).
  expect(await patch(page, { name: "Owner's name" })).toBe(200);
  expect(nameOf(songId, 1)).toBe("Owner's name");
  await ctx.close();
  await ctx2.close();
});
