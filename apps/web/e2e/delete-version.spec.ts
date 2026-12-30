import { expect, test, type Page } from "@playwright/test";
import { ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { signIn } from "./mailpit";
import { clientPage, engineerShares, wav } from "./share";
import { adminAddVersion, adminCreateTrack, adminSql, captureAction, expectOriginRefused, postedTo, replayAction } from "./tamper";
import { DEV, DEV2 } from "./users";
import { trackIdOf, uploadNextVersion } from "./projects";

// Delete one version (#138, ADR 0016): from the Manage versions dialog (the track's ⋯ menu or the version picker), a
// plain confirm, database first, then the version's one object in storage (RustFS locally). The database refuses a
// version with comments, one in a review and a track's only version; numbers are never reused. The refused test replays
// the deleteVersion Server Action (ADR 0022).

const s3 = new S3Client({
  region: "us-east-1",
  endpoint: "http://127.0.0.1:55340",
  forcePathStyle: true,
  credentials: { accessKeyId: "mixdown-dev", secretAccessKey: "mixdown-dev-secret" },
});

/** Keys stored for a track (`{workspace}/{track}/…`). */
async function trackObjects(trackId: string): Promise<string[]> {
  const keys: string[] = [];
  let token: string | undefined;
  do {
    const page = await s3.send(new ListObjectsV2Command({ Bucket: "mixdown-local", ContinuationToken: token }));
    for (const o of page.Contents ?? []) if (o.Key?.includes(`/${trackId}/`)) keys.push(o.Key);
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return keys;
}

const versionRegion = (page: Page) => page.getByRole("region", { name: "Mix" });
const picker = (page: Page) => page.getByRole("button", { name: /^Mix version/ });
const dialog = (page: Page) => page.getByRole("dialog");
const row = (page: Page, n: number) => dialog(page).getByRole("listitem", { name: `v${n}`, exact: true });

async function uploadVersion(page: Page, n: number) {
  await uploadNextVersion(page, n, { name: `mix v${n}.wav`, mimeType: "audio/wav", buffer: wav(3 + n) });
  await expect(versionRegion(page)).toContainText(`mix v${n}`, { timeout: 30_000 });
}

const versionIds = (trackId: string) =>
  Object.fromEntries(
    adminSql(`select version_number || '=' || id from public.versions where track_id = '${trackId}'`)
      .split("\n")
      .filter(Boolean)
      .map((l) => l.split("=") as [string, string]),
  ) as Record<string, string>;

/** Waits until the audio worker has stored a client preview for each of the track's `n` versions (ADR 0026, #455). */
async function previewsMade(trackId: string, n: number) {
  await expect
    .poll(async () => (await trackObjects(trackId)).filter((k) => k.endsWith(".preview.m4a")).length, { timeout: 60_000 })
    .toBe(n);
}

test("the engineer deletes the wrong upload: its audio goes, the latest is current, and its number isn't reused", async ({ page, browser }) => {
  const title = `Delete a version ${Date.now()}`;
  const { trackUrl, sharePath } = await engineerShares(page, title);
  const trackId = trackIdOf(trackUrl);
  await uploadVersion(page, 2);
  await uploadVersion(page, 3);
  const ids = versionIds(trackId);
  // Someone commented on v1, so it stays.
  adminSql(
    `insert into public.comments (track_id, version_id, at_ms, body, author_user_id, author_name)
     select '${trackId}', '${ids["1"]}', 1000, 'Kick is loud', created_by, 'R.G.' from public.tracks where id = '${trackId}'`,
  );
  await page.reload();
  await previewsMade(trackId, 3);
  const before = await trackObjects(trackId);
  expect(before.filter((k) => k.includes("/v3-"))).toHaveLength(2); // the original and its client preview

  // From the track's ⋯ menu.
  await versionRegion(page).getByRole("button", { name: `Actions for ${title}` }).click();
  await page.getByRole("menuitem", { name: "Manage versions…" }).click();
  await expect(dialog(page).getByRole("heading", { name: `Versions of ${title}` })).toBeVisible();
  await expect(row(page, 3)).toContainText("Current");
  await expect(row(page, 1)).toContainText("Has 1 comment");
  await expect(row(page, 1).getByRole("button", { name: "Delete v1" })).toBeDisabled();

  // Delete the current version: a plain confirm says what becomes current.
  await row(page, 3).getByRole("button", { name: "Delete v3" }).click();
  await expect(dialog(page).getByRole("heading", { name: "Delete v3?" })).toBeVisible();
  await expect(dialog(page)).toContainText("v2 becomes current.");
  await dialog(page).getByRole("button", { name: "Delete v3" }).click();
  await expect(dialog(page).getByText("Deleted v3.", { exact: true })).toBeVisible();
  await expect(row(page, 3)).toHaveCount(0);
  await expect(row(page, 2)).toContainText("Current");
  await dialog(page).getByRole("button", { name: "Cancel" }).click();

  // Its objects (the original and its client preview) are gone from storage; the others stay.
  await expect.poll(async () => (await trackObjects(trackId)).filter((k) => k.includes("/v3-")), { timeout: 15_000 }).toHaveLength(0);
  expect((await trackObjects(trackId)).length).toBe(before.length - 2);

  // The picker opens on v2, the current one, and lists v2 and v1.
  await page.reload();
  await expect(picker(page)).toHaveAccessibleName(/^Mix version: v2\b.*Current/);
  await picker(page).click();
  await expect(page.getByRole("option")).toHaveCount(2);
  // The picker's own "Manage versions…" opens the same dialog.
  await page.getByRole("button", { name: "Manage versions…" }).click();
  await expect(dialog(page).getByRole("heading", { name: `Versions of ${title}` })).toBeVisible();
  await dialog(page).getByRole("button", { name: "Cancel" }).click();

  // The next upload is v4, not v3 again.
  await expect(versionRegion(page).getByRole("button", { name: `Upload v4 of ${title}` })).toBeVisible();
  await uploadVersion(page, 4);
  await expect(picker(page)).toHaveAccessibleName(/^Mix version: v4\b/);

  // The client sees v4, v2 and v1, and no Manage versions.
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);
  await picker(client).click();
  await expect(client.getByRole("option")).toHaveCount(3);
  await expect(client.getByRole("option", { name: /^v3/ })).toHaveCount(0);
  await expect(client.getByRole("button", { name: "Manage versions…" })).toHaveCount(0);
  await ctx.close();
});

test("keyboard focus follows the delete confirm: to its heading, back to the delete button, and on after a delete (#901)", { tag: "@webkit" }, async ({ page }) => {
  const title = `Focus ${Date.now()}`;
  await signIn(page, DEV);
  const track = await adminCreateTrack(DEV, title);
  await adminAddVersion(DEV, track.id, 1);
  await adminAddVersion(DEV, track.id, 2);
  await adminAddVersion(DEV, track.id, 3);
  await page.goto(`/projects/${track.project_id}`);
  await versionRegion(page).getByRole("button", { name: `Actions for ${title}` }).click();
  await page.getByRole("menuitem", { name: "Manage versions…" }).click();
  const firstControl = row(page, 3).getByRole("button", { name: "Move v3" });
  await expect(firstControl).toBeFocused(); // opening starts there, not on the heading
  const trash = row(page, 2).getByRole("button", { name: "Delete v2" });
  const confirm = dialog(page).getByRole("heading", { name: "Delete v2?" });

  await trash.press("Enter");
  await expect(confirm).toBeFocused();
  await dialog(page).getByRole("button", { name: "Cancel" }).press("Enter");
  await expect(trash).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(confirm).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trash).toBeFocused();

  await page.keyboard.press("Enter");
  await dialog(page).getByRole("button", { name: "Delete v2" }).press("Enter");
  await expect(dialog(page).getByText("Deleted v2.", { exact: true })).toBeVisible();
  await expect(row(page, 2)).toHaveCount(0); // the refresh is in, so the dialog can close: until then Escape is refused (#971)
  await expect(dialog(page).getByRole("heading", { name: `Versions of ${title}` })).toBeFocused(); // its row is gone

  // Opened again, it starts on the first control, not the heading.
  await page.keyboard.press("Escape");
  await versionRegion(page).getByRole("button", { name: `Actions for ${title}` }).click();
  await page.getByRole("menuitem", { name: "Manage versions…" }).click();
  await expect(firstControl).toBeFocused();
});

test("a client, another studio and a cross-origin request can't delete a version", async ({ page, browser }) => {
  const title = `Keep my versions ${Date.now()}`;
  const { trackUrl, sharePath } = await engineerShares(page, title);
  const trackId = trackIdOf(trackUrl);
  await uploadVersion(page, 2);
  const v2 = versionIds(trackId)["2"];
  await previewsMade(trackId, 2);
  const objects = await trackObjects(trackId);
  // The owner's delete of v2, captured (never sent), to replay with other sessions and versions.
  await versionRegion(page).getByRole("button", { name: `Actions for ${title}` }).click();
  await page.getByRole("menuitem", { name: "Manage versions…" }).click();
  await row(page, 2).getByRole("button", { name: "Delete v2" }).click();
  const call = await captureAction(page, () => dialog(page).getByRole("button", { name: "Delete v2" }).click());
  await page.reload();
  const callDelete = async (p: Page, versionId: string) => {
    const r = (await replayAction(p.request, call, [{ versionId }])) as { ok: boolean; error?: string };
    return r.ok ? "ok" : r.error;
  };

  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);
  // Posted to the studio's project page, the proxy sends a client to /login. Their own review page imports
  // version-actions.ts for Make current, but Next serves only the actions a page uses, so it answers `{}` there.
  // delete_version refuses a guest too (pgTAP, delete_version.test.sql).
  await expect(callDelete(client, v2)).rejects.toThrow();
  await expect(replayAction(client.request, postedTo(call, client.url()), [{ versionId: v2 }])).rejects.toThrow(/no action result \(HTTP 200\): \{\}/);

  const { ctx: ctx2, page: other } = await clientPage(browser);
  await signIn(other, DEV2);
  expect(await callDelete(other, v2)).toBe("You can't delete this version. It may already be deleted.");

  await expectOriginRefused(page.request, call, [{ versionId: v2 }]);

  // The owner can't delete the only version either, once v2 is gone.
  expect(await callDelete(page, v2)).toBe("ok");
  expect(await callDelete(page, versionIds(trackId)["1"])).toBe("This is the track's only version. Delete the track instead.");

  // Only the owner's own delete of v2 happened: v1 and its audio are still there.
  expect(Object.keys(versionIds(trackId))).toEqual(["1"]);
  await expect.poll(async () => (await trackObjects(trackId)).length).toBe(objects.length - 2); // v2 and its preview
  await ctx.close();
  await ctx2.close();
});
