import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { clientPage, engineerShares, wav } from "./share";
import { adminProjectSongs } from "./tamper";
import { DEV2 } from "./users";
import { songIdOf, TRACK_URL } from "./projects";

// Rename a track (#137, ADR 0016): a pencil to the right of the name, in the track sheet and the player's heading.
// Clicking away or Enter saves, Esc cancels. The refused test calls the Route Handler directly.

const sheet = (page: Page) => page.getByRole("table", { name: "Tracks" });
const nameInput = (page: Page) => page.getByRole("textbox", { name: "Track name" });

/** Waits for the rename's PATCH to answer 200 while `act` runs (the name shows before the server has saved it). */
async function saved(page: Page, act: () => Promise<void>) {
  const res = page.waitForResponse((r) => r.request().method() === "PATCH" && r.url().includes("/api/songs/"));
  await act();
  expect((await res).status()).toBe(200);
}

const callRename = (page: Page, songId: string, title: string) =>
  page.evaluate(
    async ([id, t]) => {
      const res = await fetch(`/api/songs/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: t }),
      });
      return res.status;
    },
    [songId, title] as const,
  );

/** The engineer's two-track project with a share link; lands on track 2. */
async function album(page: Page, stamp: number) {
  const first = `Night drive ${stamp}`;
  const { songUrl, projectUrl, projectId, sharePath } = await engineerShares(page, first);
  await page.goto(`${projectUrl}/tracks/new`);
  const second = `Overpass ${stamp}`;
  await page.getByLabel("Title").fill(second);
  await page.getByLabel("Mix").setInputFiles({ name: "second.wav", mimeType: "audio/wav", buffer: wav(4) });
  await page.getByRole("button", { name: "Add track and upload" }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 30_000 });
  return { first, second, firstId: songIdOf(songUrl), secondId: songIdOf(page.url()), projectId, sharePath };
}

test("the engineer renames tracks inline, and the client's link shows the new names", async ({ page, browser }) => {
  const stamp = Date.now();
  const { first, second, projectId, sharePath } = await album(page, stamp);

  // Another track's row: the pencil turns its name into an input; Enter saves.
  const row = sheet(page).getByRole("row", { name: first });
  await row.getByRole("button", { name: `Rename ${first}` }).click();
  await expect(nameInput(page)).toHaveValue(first);
  await expect(page.getByText("Saves when you click away or press Enter · Esc cancels")).toBeVisible();
  await nameInput(page).fill(`  Night drive (alt) ${stamp} `);
  await saved(page, () => nameInput(page).press("Enter"));
  await expect(sheet(page).getByRole("link", { name: `Night drive (alt) ${stamp}` })).toBeVisible();

  // Esc cancels.
  // The heading reads as the number and name only; its pencil sits beside it.
  const heading = page.getByRole("heading", { level: 2, name: second });
  const headPencil = heading.locator("xpath=following-sibling::button");
  await expect(heading).not.toHaveAccessibleName(/Rename/);
  await expect(headPencil).toHaveAccessibleName(`Rename ${second}`);
  await headPencil.click();
  await nameInput(page).fill("Never saved");
  await nameInput(page).press("Escape");
  await expect(nameInput(page)).toHaveCount(0);
  await expect(heading).toContainText(second);
  // An empty name reverts.
  await headPencil.click();
  await nameInput(page).fill("   ");
  await nameInput(page).press("Enter");
  await expect(heading).toContainText(second);

  // The player's heading: clicking away saves.
  await headPencil.click();
  await nameInput(page).fill(`Long way round ${stamp}`);
  await saved(page, () => page.getByRole("heading", { level: 1 }).click());
  await expect(page.getByRole("heading", { level: 2, name: `Long way round ${stamp}` })).toBeVisible();

  // Saved, not just shown: a reload and the database agree (and the stored names are trimmed).
  await page.reload();
  await expect(sheet(page)).toContainText(`Night drive (alt) ${stamp}`);
  await expect(sheet(page)).toContainText(`Long way round ${stamp}`);
  expect((await adminProjectSongs(projectId)).map((s) => s.title)).toEqual([`Night drive (alt) ${stamp}`, `Long way round ${stamp}`]);

  // The client's review link shows the new names.
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/review\//);
  await expect(client.getByText(`Night drive (alt) ${stamp}`).first()).toBeVisible();
  await expect(client.getByText(`Long way round ${stamp}`).first()).toBeVisible();
  await expect(client.getByRole("button", { name: /^Rename / })).toHaveCount(0);
  await ctx.close();
});

test("a client, another studio and a cross-origin request can't rename a track", async ({ page, browser }) => {
  const title = `Keep my name ${Date.now()}`;
  const { songUrl, projectId, sharePath } = await engineerShares(page, title);
  const songId = songIdOf(songUrl);

  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/review\//);
  expect(await callRename(client, songId, "Client was here")).toBe(403);

  const { ctx: ctx2, page: other } = await clientPage(browser);
  await signIn(other, DEV2);
  expect(await callRename(other, songId, "Another studio was here")).toBe(403);

  const res = await page.request.patch(`/api/songs/${songId}`, {
    headers: { origin: "https://evil.example", "content-type": "application/json" },
    data: { title: "Cross-site was here" },
  });
  expect(res.status()).toBe(403);
  // The owner's own request with a bad title is refused too.
  expect(await callRename(page, songId, "x".repeat(201))).toBe(400);

  expect((await adminProjectSongs(projectId)).map((s) => s.title)).toEqual([title]);
  await ctx.close();
  await ctx2.close();
});
