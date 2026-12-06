import { expect, test, type Browser, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { signIn } from "./mailpit";
import { clientPage, engineerShares, revokeProjectLink, wav } from "./share";
import { adminSetClientAccess, adminSql } from "./tamper";
import { DEV } from "./users";
import { openAddTrack, trackIdOf, TRACK_URL, uploadNextVersion } from "./projects";

// Download the original of the current version (#92, mockup A): exactly the uploaded file, byte for byte, under its
// original file name (RG, 2026-12-01), for the studio, and for everyone with the link once the project allows downloads
// before release (Open, #427; client-access.spec.ts covers Listen only and Preview). Older versions offer the current one
// instead, and the route refuses them (409, a UX rule rather than a boundary: playback signs any visible version); a revoked link answers 404, like playback (ADR 0003).

const card = (page: Page) => page.getByRole("region", { name: "Mix" });

/**
 * Presses Download and returns the saved file's name and bytes, and the Content-Disposition storage sent. (Chromium names
 * a non-ASCII download "download" when its locale isn't UTF-8, as in some containers, so a non-ASCII name is checked
 * on the header.)
 */
async function download(page: Page, button = card(page).getByTestId("download")) {
  const fromStorage = page.waitForResponse((r) => /^http:\/\/127\.0\.0\.1:55340\//.test(r.url()));
  const saved = page.waitForEvent("download");
  await button.click();
  const [file, response] = await Promise.all([saved, fromStorage]);
  return {
    name: file.suggestedFilename(),
    bytes: await readFile((await file.path())!),
    disposition: await response.headerValue("content-disposition"),
  };
}

/** The client opens the share link and lands on the review page. */
async function clientOpens(browser: Browser, sharePath: string) {
  const { ctx, page } = await clientPage(browser);
  await page.goto(sharePath);
  await page.getByRole("button", { name: "Listen" }).click();
  await expect(page).toHaveURL(/\/review\//);
  return { ctx, client: page };
}

test("a client downloads the current version's original under its file name; an older version offers the current one (#92)", async ({
  page,
  browser,
}) => {
  const { sharePath, projectUrl, projectId } = await engineerShares(page, `Download ${Date.now()}`);
  await adminSetClientAccess(projectId, "open");
  const v2 = wav(5);
  await uploadNextVersion(page, 2, { name: "Café – vocal up (final).wav", mimeType: "audio/wav", buffer: v2 });
  await expect(card(page)).toContainText("vocal up (final)", { timeout: 30_000 });

  const { ctx, client } = await clientOpens(browser, sharePath);
  // v2 is current: the button, after the file's details.
  await expect(card(client).getByTestId("download-current")).toHaveCount(0);
  const got = await download(client);
  // The original name, non-ASCII and all (filename*), with an ASCII stand-in for old clients.
  expect(got.disposition).toBe(
    `attachment; filename="Caf_ _ vocal up (final).wav"; filename*=UTF-8''Caf%C3%A9%20%E2%80%93%20vocal%20up%20%28final%29.wav`,
  );
  expect(got.bytes.equals(v2)).toBe(true); // byte for byte

  // On v1 there's no button: a line switches the player to the current version, where the button is.
  const older = new URL(client.url());
  older.searchParams.set("v", "1");
  await client.goto(older.toString());
  const v1Id = await card(client).getAttribute("data-version-id");
  await expect(card(client).getByTestId("download")).toHaveCount(0);
  const line = card(client).getByTestId("download-current");
  await expect(line).toHaveText("Download the current version (v2)");
  await line.getByRole("button", { name: "current version (v2)" }).click();
  await expect(client).toHaveURL(/[?&]v=2\b/);
  await expect(card(client).getByTestId("download")).toBeVisible();
  await expect(line).toHaveCount(0);

  // The route checks both, whatever the page shows: an older version is refused (a UX rule: playback still streams it)…
  const old = await client.request.get(`/api/versions/${v1Id}/download`);
  expect(old.status()).toBe(409);
  expect(await old.json()).toEqual({ error: "Only the current version can be downloaded. Reload to get it." });
  // …and so is everything once the link is revoked (RLS: not visible is 404).
  const v2Id = await card(client).getAttribute("data-version-id");
  expect((await client.request.get(`/api/versions/${v2Id}/download`)).status()).toBe(200);
  await revokeProjectLink(page, projectUrl);
  const revoked = await client.request.get(`/api/versions/${v2Id}/download`);
  expect(revoked.status()).toBe(404);
  await ctx.close();
});

test("the studio downloads too, and an AIFF gives the AIFF itself, not its FLAC playback copy (#92)", async ({ page }) => {
  await signIn(page, DEV);
  await openAddTrack(page);
  await page.getByLabel("Title").fill(`Download AIFF ${Date.now()}`);
  const fixture = path.join(__dirname, "fixtures", "tone-3s.aiff");
  await page.getByLabel("Mix").setInputFiles(fixture);
  await page.getByRole("button", { name: "Add track and upload" }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 30_000 });
  const playbackKey = adminSql(`select playback_object_key from public.versions where track_id = '${trackIdOf(page.url())}';`);
  expect(playbackKey).toMatch(/\.play\.flac$/); // a copy exists, and isn't what downloads

  const got = await download(page);
  expect(got.name).toBe("tone-3s.aiff");
  expect(got.bytes.equals(await readFile(fixture))).toBe(true);
});
