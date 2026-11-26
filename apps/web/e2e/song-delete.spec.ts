import { expect, test, type Page } from "@playwright/test";
import { ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { signIn } from "./mailpit";
import { clientPage, engineerShares } from "./share";
import { DEV2 } from "./users";
import { PROJECT_URL } from "./projects";

// Delete a song (ADR 0016, #25): database first, then every object under the song's prefix in storage (RustFS
// locally, the fixed dev values from .env.example). The "refused" tests call the Route Handler directly.

const s3 = new S3Client({
  region: "us-east-1",
  endpoint: "http://127.0.0.1:55340",
  forcePathStyle: true,
  credentials: { accessKeyId: "mixdown-dev", secretAccessKey: "mixdown-dev-secret" },
});

/** Keys stored for a song (`{workspace}/{song}/…`), whatever its workspace. */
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

const songIdOf = (url: string) => new URL(url).pathname.split("/").pop()!;

/** DELETE /api/songs/:id from the page, with its session, as the dialog does. */
const callDelete = (page: Page, songId: string) =>
  page.evaluate(async (id) => {
    const res = await fetch(`/api/songs/${id}`, { method: "DELETE", headers: { "content-type": "application/json" } });
    return res.status;
  }, songId);

test("the engineer deletes a song: it, its audio and the client's access are gone", async ({ page, browser }) => {
  const title = `Delete me ${Date.now()}`;
  const { songUrl, sharePath } = await engineerShares(page, title);
  const songId = songIdOf(songUrl);

  // A client comments, so there's something to cascade.
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/listen\//);
  const listenUrl = client.url();
  await client.getByLabel("Comment", { exact: true }).focus();
  await client.getByLabel("Your name").fill("C.S.");
  await client.getByLabel("Comment", { exact: true }).fill("Bass is muddy");
  await client.getByRole("button", { name: "Post comment" }).click();
  await expect(client.getByText("Bass is muddy")).toBeVisible();

  expect((await songObjects(songId)).length).toBeGreaterThan(0);

  // Reach the song in-app from its project page (client-side navigation), the usual path: the message must still show.
  await page.getByRole("link", { name: /^← / }).click();
  await expect(page).toHaveURL(PROJECT_URL);
  const projectUrl = page.url();
  await page.getByRole("table", { name: "Tracks" }).getByRole("link", { name: title }).click();
  await expect(page).toHaveURL(songUrl);
  await page.getByRole("button", { name: "Delete song…" }).click();
  const dialog = page.getByRole("dialog", { name: `Delete ${title}?` });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("delete-counts")).toContainText("1 version");
  await expect(dialog.getByTestId("delete-counts")).toContainText("1 comment");
  await expect(dialog.getByTestId("delete-counts")).toContainText('C.S. will see "no longer active"');

  // Only the exact title (case-sensitive, spaces around ignored) enables it.
  const confirm = dialog.getByRole("button", { name: "Delete song" });
  const field = dialog.getByLabel(/^Type .* to confirm$/);
  await expect(confirm).toBeDisabled();
  await field.fill(title.toLowerCase());
  await expect(confirm).toBeDisabled();
  // Esc closes without deleting.
  await field.press("Escape");
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Delete song…" }).click();
  await field.fill(`  ${title} `);
  await expect(confirm).toBeEnabled();
  await field.press("Enter");

  // Back on its project, now empty: deleting the last song keeps the project (ADR 0017).
  await expect(page).toHaveURL(projectUrl);
  await expect(page.getByText(`Deleted ${title}.`, { exact: true })).toBeVisible();
  await expect(page.getByText("No tracks yet")).toBeVisible();
  // Shown once: not on a later in-app visit, nor after a reload.
  await page.getByRole("link", { name: "Add track" }).click();
  await expect(page).toHaveURL(/\/tracks\/new$/);
  await page.getByRole("link", { name: /^← / }).click();
  await expect(page).toHaveURL(projectUrl);
  await expect(page.getByText("No tracks yet")).toBeVisible();
  await expect(page.getByText(`Deleted ${title}.`)).toHaveCount(0);
  await page.reload();
  await expect(page.getByText(`Deleted ${title}.`)).toHaveCount(0);
  expect(await songObjects(songId)).toEqual([]);

  // The client: the link is no longer active, and /listen is not found.
  await client.goto(listenUrl);
  await expect(client.getByRole("heading", { name: "This mix isn't available" })).toBeVisible();
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client.getByText("This link is no longer active. Ask for a new one.")).toBeVisible();
  await ctx.close();
});

test("a client, another workspace and a cross-origin request can't delete a song", async ({ page, browser }) => {
  const { songUrl, sharePath } = await engineerShares(page, `Keep me ${Date.now()}`);
  const songId = songIdOf(songUrl);
  const objects = await songObjects(songId);
  expect(objects.length).toBeGreaterThan(0);

  // A client with the link.
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/listen\//);
  expect(await callDelete(client, songId)).toBe(403);

  // Another workspace's engineer.
  const { ctx: ctx2, page: other } = await clientPage(browser);
  await signIn(other, DEV2);
  expect(await callDelete(other, songId)).toBe(403);

  // The owner, from another site (no same-origin JSON request).
  const res = await page.request.delete(`/api/songs/${songId}`, {
    headers: { origin: "https://evil.example", "content-type": "application/json" },
  });
  expect(res.status()).toBe(403);

  // Still there, with its audio.
  await page.goto(songUrl);
  await expect(page.getByRole("button", { name: "Delete song…" })).toBeVisible();
  expect(await songObjects(songId)).toEqual(objects);
  await ctx.close();
  await ctx2.close();
});
