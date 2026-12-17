import { expect, test, type Page, type Route } from "@playwright/test";
import { ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { signIn } from "./mailpit";
import { clientPage, engineerShares } from "./share";
import { captureAction, expectOriginRefused, replayAction } from "./tamper";
import { DEV2 } from "./users";
import { projectPathOf, trackIdOf } from "./projects";

// Delete a track (ADR 0016, #25): database first, then every object under the track's prefix in storage (RustFS
// locally, the fixed dev values from .env.example). The "refused" test replays the deleteTrack Server Action (ADR 0022).

const s3 = new S3Client({
  region: "us-east-1",
  endpoint: "http://127.0.0.1:55340",
  forcePathStyle: true,
  credentials: { accessKeyId: "mixdown-dev", secretAccessKey: "mixdown-dev-secret" },
});

/** Keys stored for a track (`{workspace}/{track}/…`), whatever its workspace. */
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

test("the engineer deletes a track from its ⋯ menu: it and its audio are gone, for the client too", async ({ page, browser }) => {
  const title = `Delete me ${Date.now()}`;
  const { trackUrl, sharePath } = await engineerShares(page, title);
  const trackId = trackIdOf(trackUrl);

  // A client comments, so there's something to cascade.
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/review\//);
  const listenUrl = client.url();
  await client.getByLabel("Comment", { exact: true }).focus();
  await client.getByLabel("Your name").fill("C.S.");
  await client.getByLabel("Comment", { exact: true }).fill("Bass is muddy");
  await client.getByRole("button", { name: "Post comment" }).click();
  await expect(client.getByText("Bass is muddy")).toBeVisible();

  expect((await trackObjects(trackId)).length).toBeGreaterThan(0);

  // From the track's ⋯ menu on its project page (#246); the page re-renders in place, and the message must still show.
  await page.goto(trackUrl);
  const projectUrl = projectPathOf(trackUrl);
  const menu = page.getByRole("button", { name: `Actions for ${title}` });
  await menu.click();
  await page.getByRole("menuitem", { name: "Delete track…" }).click();
  const dialog = page.getByRole("dialog", { name: `Delete ${title}?` });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("delete-counts")).toContainText("1 version");
  await expect(dialog.getByTestId("delete-counts")).toContainText("1 comment");
  // The share link belongs to the project (#20): deleting a track doesn't revoke it.
  await expect(dialog.getByTestId("delete-counts")).not.toContainText("share link");

  // Only the exact title (case-sensitive, spaces around ignored) enables it.
  const confirm = dialog.getByRole("button", { name: "Delete track" });
  const field = dialog.getByLabel(/^Type .* to confirm$/);
  await expect(confirm).toBeDisabled();
  await field.fill(title.toLowerCase());
  await expect(confirm).toBeDisabled();
  // Esc closes without deleting.
  await field.press("Escape");
  await expect(dialog).toBeHidden();
  await menu.click();
  await page.getByRole("menuitem", { name: "Delete track…" }).click();
  await field.fill(`  ${title} `);
  await expect(confirm).toBeEnabled();
  // A failed delete puts focus back in the field, described by the error (#752): the button that was clicked is
  // disabled while it saves, which would otherwise drop focus to the top of the page.
  const refuse = (route: Route) => (route.request().headers()["next-action"] ? route.abort() : route.fallback());
  await page.route("**/*", refuse);
  await confirm.click();
  await expect(field).toBeFocused();
  await expect(field).toHaveAccessibleDescription("Couldn't reach the server. Try again.");
  await page.unroute("**/*", refuse);
  await field.press("Enter");

  // Back on its project, now empty: deleting the last track keeps the project (ADR 0017).
  await expect(page).toHaveURL(new RegExp(`${projectUrl}$`));
  await expect(page.getByText(`Deleted ${title}.`, { exact: true })).toBeVisible();
  await expect(page.getByText("No tracks yet")).toBeVisible();
  // Shown once: not on a later in-app visit, nor after a reload.
  await page.getByRole("link", { name: "Add track" }).click();
  await expect(page).toHaveURL(/\/tracks\/new$/);
  await page.getByRole("link", { name: /^← / }).click();
  await expect(page).toHaveURL(new RegExp(`${projectUrl}$`));
  await expect(page.getByText("No tracks yet")).toBeVisible();
  await expect(page.getByText(`Deleted ${title}.`)).toHaveCount(0);
  await page.reload();
  await expect(page.getByText(`Deleted ${title}.`)).toHaveCount(0);
  // Polled: a client preview the worker stores after the delete is removed by the worker itself (ADR 0026, #455).
  await expect.poll(() => trackObjects(trackId), { timeout: 15_000 }).toEqual([]);

  // The client: the project's link still works, but the track is gone from their view.
  await client.goto(listenUrl);
  await expect(client.getByText("No tracks have been shared yet.")).toBeVisible();
  await expect(client.getByText("Bass is muddy")).toHaveCount(0);
  await expect(client.locator("audio")).toHaveCount(0);
  await ctx.close();
});

test("a client, another workspace and a cross-origin request can't delete a track", async ({ page, browser }) => {
  const title = `Keep me ${Date.now()}`;
  const { trackUrl, sharePath } = await engineerShares(page, title);
  const trackId = trackIdOf(trackUrl);
  // The original and, once the audio worker has made it, its client preview (ADR 0026, #455).
  await expect.poll(async () => (await trackObjects(trackId)).length, { timeout: 60_000 }).toBe(2);
  const objects = await trackObjects(trackId);
  // The owner's delete, captured (never sent), to replay with other sessions.
  await page.goto(trackUrl);
  await page.getByRole("button", { name: `Actions for ${title}` }).click();
  await page.getByRole("menuitem", { name: "Delete track…" }).click();
  const dialog = page.getByRole("dialog", { name: `Delete ${title}?` });
  await dialog.getByLabel(/^Type .* to confirm$/).fill(title);
  const call = await captureAction(page, () => dialog.getByRole("button", { name: "Delete track" }).click());
  await page.reload();
  const callDelete = async (p: Page) => {
    const r = (await replayAction(p.request, call, [{ trackId }])) as { ok: boolean; error?: string };
    return r.ok ? "ok" : r.error;
  };

  // A client with the link can't reach the action: only studio pages use project-actions.ts, and the proxy sends a client
  // from them to /login (posted to their own review page, Next answers `{}`). This proves the proxy; the database's refusal is in pgTAP.
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/review\//);
  await expect(callDelete(client)).rejects.toThrow();

  // Another workspace's engineer.
  const { ctx: ctx2, page: other } = await clientPage(browser);
  await signIn(other, DEV2);
  expect(await callDelete(other)).toBe("You can't delete this track. It may already be deleted.");

  // The owner, from another site.
  await expectOriginRefused(page.request, call, [{ trackId }]);
  expect(await replayAction(page.request, call, [{ trackId: "nope" }])).toEqual({ ok: false, error: "Invalid request." });

  // Still there, with its audio.
  await page.goto(trackUrl);
  await expect(page.getByRole("button", { name: /^Actions for Keep me / })).toBeVisible();
  await expect(page.locator("audio")).toHaveCount(1);
  expect(await trackObjects(trackId)).toEqual(objects);
  await ctx.close();
  await ctx2.close();
});
