import { expect, test, type Page } from "@playwright/test";
import { ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { signIn } from "./mailpit";
import { clientPage, engineerShares, wav } from "./share";
import { adminSql, captureAction, expectOriginRefused, postedTo, replayAction } from "./tamper";
import { DEV2 } from "./users";
import { songIdOf, uploadNextVersion } from "./projects";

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

/** Keys stored for a song (`{workspace}/{song}/…`). */
async function songObjects(songId: string): Promise<string[]> {
  const keys: string[] = [];
  let token: string | undefined;
  do {
    const page = await s3.send(new ListObjectsV2Command({ Bucket: "mixdown-local", ContinuationToken: token }));
    for (const o of page.Contents ?? []) if (o.Key?.includes(`/${songId}/`)) keys.push(o.Key);
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return keys;
}

const mixRegion = (page: Page) => page.getByRole("region", { name: "Mix" });
const picker = (page: Page) => page.getByRole("button", { name: /^Mix version/ });
const dialog = (page: Page) => page.getByRole("dialog");
const row = (page: Page, n: number) => dialog(page).getByRole("listitem", { name: `v${n}`, exact: true });

async function uploadVersion(page: Page, n: number) {
  await uploadNextVersion(page, n, { name: `mix v${n}.wav`, mimeType: "audio/wav", buffer: wav(3 + n) });
  await expect(mixRegion(page)).toContainText(`mix v${n}.wav`, { timeout: 30_000 });
}

const versionIds = (songId: string) =>
  Object.fromEntries(
    adminSql(`select version_number || '=' || id from public.mix_versions where song_id = '${songId}'`)
      .split("\n")
      .filter(Boolean)
      .map((l) => l.split("=") as [string, string]),
  ) as Record<string, string>;

test("the engineer deletes the wrong upload: its audio goes, the latest is current, and its number isn't reused", async ({ page, browser }) => {
  const title = `Delete a version ${Date.now()}`;
  const { songUrl, sharePath } = await engineerShares(page, title);
  const songId = songIdOf(songUrl);
  await uploadVersion(page, 2);
  await uploadVersion(page, 3);
  const ids = versionIds(songId);
  // Someone commented on v1, so it stays.
  adminSql(
    `insert into public.comments (song_id, version_id, at_ms, body, author_user_id, author_name)
     select '${songId}', '${ids["1"]}', 1000, 'Kick is loud', created_by, 'R.G.' from public.songs where id = '${songId}'`,
  );
  await page.reload();
  const before = await songObjects(songId);
  expect(before.filter((k) => k.includes("/v3-"))).toHaveLength(1);

  // From the track's ⋯ menu.
  await mixRegion(page).getByRole("button", { name: `Actions for ${title}` }).click();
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

  // Its object is gone from storage; the others stay.
  await expect.poll(async () => (await songObjects(songId)).filter((k) => k.includes("/v3-"))).toHaveLength(0);
  expect((await songObjects(songId)).length).toBe(before.length - 1);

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
  await expect(mixRegion(page).getByRole("button", { name: `Upload v4 of ${title}` })).toBeVisible();
  await uploadVersion(page, 4);
  await expect(picker(page)).toHaveAccessibleName(/^Mix version: v4\b/);

  // The client sees v4, v2 and v1, and no Manage versions.
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/review\//);
  await picker(client).click();
  await expect(client.getByRole("option")).toHaveCount(3);
  await expect(client.getByRole("option", { name: /^v3/ })).toHaveCount(0);
  await expect(client.getByRole("button", { name: "Manage versions…" })).toHaveCount(0);
  await ctx.close();
});

test("a client, another studio and a cross-origin request can't delete a version", async ({ page, browser }) => {
  const title = `Keep my versions ${Date.now()}`;
  const { songUrl, sharePath } = await engineerShares(page, title);
  const songId = songIdOf(songUrl);
  await uploadVersion(page, 2);
  const v2 = versionIds(songId)["2"];
  const objects = await songObjects(songId);
  // The owner's delete of v2, captured (never sent), to replay with other sessions and versions.
  await mixRegion(page).getByRole("button", { name: `Actions for ${title}` }).click();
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
  await client.getByRole("button", { name: "Listen" }).click();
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
  expect(await callDelete(page, versionIds(songId)["1"])).toBe("This is the track's only version. Delete the track instead.");

  // Only the owner's own delete of v2 happened: v1 and its audio are still there.
  expect(Object.keys(versionIds(songId))).toEqual(["1"]);
  await expect.poll(async () => (await songObjects(songId)).length).toBe(objects.length - 1);
  await ctx.close();
  await ctx2.close();
});
