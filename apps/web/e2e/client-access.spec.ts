import { expect, test, type Browser, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { clientPage, closeShare, engineerShares, openShare } from "./share";
import { adminAddVersion, adminCreateTrack, adminSetClientAccess, adminSql } from "./tamper";
import { trackIdOf } from "./projects";
import { DEV } from "./users";

// What clients get before release (#427, ADR 0025, mockups approved in PR #545). The share dialog asks two questions
// the first time; the client's player follows the answer: Listen only (no Download), Open (Download), Preview (the
// preview's tag and line, no Download). One tamper test per rule proves the routes refuse whatever the page shows; the
// rules themselves are pgTAP (supabase/tests/database/client_access.test.sql).

test.describe.configure({ mode: "parallel" });

const card = (page: Page) => page.getByRole("region", { name: "Mix" });
const access = (projectId: string) =>
  adminSql(`select client_access || ',' || payment_required from public.projects where id = '${projectId}'`);

async function clientOpens(browser: Browser, sharePath: string) {
  const { ctx, page } = await clientPage(browser);
  await page.goto(sharePath);
  await page.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(page).toHaveURL(/\/review\//);
  return { ctx, client: page };
}

test("the first share asks what clients get, and the live link changes it", async ({ page }) => {
  await signIn(page, DEV);
  const track = await adminCreateTrack(DEV, `First share ${Date.now()}`);
  await page.goto(`/projects/${track.project_id}`);
  const panel = await openShare(page);
  const section = panel.getByRole("region", { name: "What clients get before release" });
  const paid = section.getByRole("group", { name: "Get paid before files go out?" });
  const downloads = section.getByRole("switch", { name: "Allow downloads before release?" });
  const create = panel.getByRole("button", { name: "Create link" });

  // Nothing picked: no link until the first question is answered.
  await expect(paid.getByRole("button", { pressed: true })).toHaveCount(0);
  await expect(create).toBeDisabled();
  await expect(panel.getByTestId("no-link")).toContainText("No link yet. Answer “Get paid” below");

  // Yes keeps full quality (#849), with one quiet line; downloads shown but disabled.
  const hear = section.getByRole("group", { name: "What do clients hear?" });
  await paid.getByRole("button", { name: "Yes" }).click();
  await expect(hear.getByRole("button", { pressed: true })).toHaveText("Full quality");
  await expect(section.getByTestId("access-line")).toContainText("Downloads stay off until the files are paid for.");
  await expect(downloads).toBeDisabled();
  await expect(section).toContainText("Turn off “Get paid” to allow downloads.");
  await expect(create).toBeEnabled();
  // The preview, by choice: no downloads question, and the payment answer doesn't change it.
  await hear.getByRole("button", { name: "Lower-quality preview" }).click();
  await expect(section.getByTestId("access-line")).toContainText("192 kbps AAC until the files are paid for");
  await expect(downloads).toHaveCount(0);
  await paid.getByRole("button", { name: "No" }).click();
  await expect(hear.getByRole("button", { pressed: true })).toHaveText("Lower-quality preview");
  // Full quality without Get paid: downloads allowed, with a caution once on.
  await hear.getByRole("button", { name: "Full quality" }).click();
  await downloads.click();
  await expect(downloads).toHaveAttribute("aria-checked", "true");
  await expect(section).toContainText("Clients can download every track's current version now");
  await expect(panel).not.toContainText("preview copy");

  await create.click();
  await expect(panel.getByLabel("Share link")).toHaveValue(/\/s\//);
  expect(access(track.project_id)).toBe("open,false");

  // The live link: the same questions under "What clients get before release", saved on change.
  const live = panel.getByRole("region", { name: "What clients get before release" });
  await expect(live.getByRole("switch", { name: "Allow downloads before release?" })).toHaveAttribute("aria-checked", "true");
  await live.getByRole("button", { name: "Yes" }).click();
  await expect.poll(() => access(track.project_id)).toBe("listen,true");
  await live.getByRole("button", { name: "Lower-quality preview" }).click();
  await expect.poll(() => access(track.project_id)).toBe("preview,true");
  await closeShare(page);
  await page.reload();
  const again = await openShare(page);
  await expect(
    again.getByRole("region", { name: "What clients get before release" }).getByRole("button", { name: "Yes" }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("Listen only (the default): the original plays, no Download, and the route refuses it; Open offers it (tamper)", async ({
  page,
  browser,
}) => {
  const { sharePath, projectId } = await engineerShares(page, `Listen only ${Date.now()}`);
  const { ctx, client } = await clientOpens(browser, sharePath);
  await expect(card(client)).toBeVisible();
  await expect(card(client).getByTestId("download")).toHaveCount(0);
  await expect(card(client).getByTestId("playback-tag")).toHaveText("Lossless");
  await expect(card(client).getByTestId("preview-note")).toHaveCount(0);
  const versionId = (await card(client).getAttribute("data-version-id"))!;
  const refused = await client.request.get(`/api/versions/${versionId}/download`);
  expect(refused.status()).toBe(403);
  expect(await refused.json()).toEqual({ error: "The studio hasn't turned on downloads for this project." });
  expect((await (await client.request.get(`/api/versions/${versionId}/playback`)).json()).url).toMatch(/\.wav\?/);

  // Positive control: on Open the same client gets the button and the file.
  await adminSetClientAccess(projectId, "open");
  await client.reload();
  await expect(card(client).getByTestId("download")).toBeVisible();
  expect((await client.request.get(`/api/versions/${versionId}/download`)).status()).toBe(200);
  await ctx.close();
});

test("Preview: the client hears the preview, never the original, and a version without one plays nothing (tamper)", async ({
  page,
  browser,
}) => {
  test.slow(); // waits for the worker's preview
  const { sharePath, trackUrl, projectUrl } = await engineerShares(page, `Preview mode ${Date.now()}`);
  const trackId = trackIdOf(trackUrl);
  const preview = () => adminSql(`select coalesce(preview_object_key, '') from public.versions where track_id = '${trackId}'`);
  await expect.poll(preview, { timeout: 60_000 }).toMatch(/\.preview\.m4a$/);

  // The studio picks it in the live link's settings.
  await page.goto(projectUrl);
  const live = (await openShare(page)).getByRole("region", { name: "What clients get before release" });
  await live.getByRole("button", { name: "Lower-quality preview" }).click();
  await expect(live.getByTestId("access-line")).toContainText("192 kbps AAC");
  await closeShare(page);

  const { ctx, client } = await clientOpens(browser, sharePath);
  await expect(card(client).getByTestId("playback-tag")).toHaveText("Preview 192k");
  await expect(card(client).getByTestId("preview-note")).toHaveText(
    /^You're hearing a lower-quality preview \(192 kbps\)\. Full-quality files come when .+ releases them\.$/,
  );
  await expect(card(client).getByTestId("download")).toHaveCount(0);
  const v1 = (await card(client).getAttribute("data-version-id"))!;
  expect(await client.locator("audio").first().getAttribute("src")).toMatch(/\.preview\.m4a\?/);
  expect((await (await client.request.get(`/api/versions/${v1}/playback`)).json()).url).toMatch(/\.preview\.m4a\?/);
  expect((await client.request.get(`/api/versions/${v1}/download`)).status()).toBe(403);

  // A new version whose preview isn't made: the client gets nothing to play, never the original.
  await adminAddVersion(DEV, trackId, 2);
  await client.reload();
  const v2 = (await card(client).getAttribute("data-version-id"))!;
  expect(v2).not.toBe(v1);
  await expect(card(client)).toContainText("v2 isn't ready to play yet.");
  const notReady = await client.request.get(`/api/versions/${v2}/playback`);
  expect(notReady.status()).toBe(409);
  // The studio still hears its original.
  expect((await (await page.request.get(`/api/versions/${v2}/playback`)).json()).url).toMatch(/\.wav\?/);
  await ctx.close();
});

test("the release page disables Require payment on an Open project and points to Share", async ({ page }) => {
  await signIn(page, DEV);
  const track = await adminCreateTrack(DEV, `Open release ${Date.now()}`);
  await adminAddVersion(DEV, track.id, 1);
  await adminSetClientAccess(track.project_id, "open");
  await page.goto(`/projects/${track.project_id}/delivery`);
  await expect(page.getByRole("radio", { name: /Require payment/ })).toBeDisabled();
  await expect(page.getByRole("radio", { name: /Free download/ })).toBeEnabled();
  await page.getByTestId("payment-open-hint").getByRole("link", { name: "Share" }).click();
  await expect(page.getByRole("dialog", { name: "Share with your client" })).toBeVisible();
});

test("Get paid at Share starts the release page on Require payment, and Free download can still be picked (#928)", async ({ page }) => {
  await signIn(page, DEV);
  const track = await adminCreateTrack(DEV, `Paid release ${Date.now()}`);
  await adminAddVersion(DEV, track.id, 1);
  await page.goto(`/projects/${track.project_id}`);
  const required = page.getByRole("radio", { name: /Require payment/ });
  const free = page.getByRole("radio", { name: /Free download/ });
  const go = page.getByRole("button", { name: "Release files" });

  const panel = await openShare(page);
  await panel.getByRole("group", { name: "Get paid before files go out?" }).getByRole("button", { name: "Yes" }).click();
  await panel.getByRole("button", { name: "Create link" }).click();
  await expect(panel.getByLabel("Share link")).toHaveValue(/\/s\//);
  await closeShare(page);
  await page.getByRole("link", { name: "Release files" }).click();
  await expect(required).toBeChecked();
  await expect(go).toBeEnabled();

  // The answer is a start, not a lock: this release goes out free.
  await free.check();
  await expect(required).not.toBeChecked();
  await go.click();
  await expect(page.getByRole("heading", { level: 1, name: "Delivery" })).toBeVisible();
  expect(adminSql(`select payment from public.deliveries where project_id = '${track.project_id}'`)).toBe("free");
});
