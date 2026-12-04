import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { clientPage, engineerShares, wav } from "./share";
import { adminCreateTrack, adminProjectTracks, captureAction, expectOriginRefused, replayAction } from "./tamper";
import { DEV2 } from "./users";
import { newProject, trackIdOf, TRACK_URL } from "./projects";
import { DEV } from "./users";

// Rename a track (#137, ADR 0016): a pencil to the right of the player's heading; a track sheet row has none and renames
// through its ⋯ menu's Rename…, which opens the heading's field (#464).
// Clicking away or Enter saves, Esc cancels. The refused test replays the renameTrack Server Action (ADR 0022).

const sheet = (page: Page) => page.getByRole("table", { name: "Tracks" });
const nameInput = (page: Page) => page.getByRole("textbox", { name: "Track name" });

/** Waits for the rename's Server Action to answer 200 while `act` runs (the name shows before the server has saved it). */
async function saved(page: Page, act: () => Promise<void>) {
  const res = page.waitForResponse((r) => r.request().method() === "POST" && !!r.request().headers()["next-action"]);
  await act();
  expect((await res).status()).toBe(200);
}

/** The engineer's two-track project with a share link; lands on track 2. */
async function album(page: Page, stamp: number) {
  const first = `Night drive ${stamp}`;
  const { trackUrl, projectUrl, projectId, sharePath } = await engineerShares(page, first);
  await page.goto(`${projectUrl}/tracks/new`);
  const second = `Overpass ${stamp}`;
  await page.getByLabel("Title").fill(second);
  await page.getByLabel("Mix").setInputFiles({ name: "second.wav", mimeType: "audio/wav", buffer: wav(4) });
  await page.getByRole("button", { name: "Add track and upload" }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 30_000 });
  return { first, second, firstId: trackIdOf(trackUrl), secondId: trackIdOf(page.url()), projectId, sharePath };
}

test("the engineer renames tracks inline, and the client's link shows the new names", async ({ page, browser }) => {
  const stamp = Date.now();
  const { first, second, firstId, secondId, projectId, sharePath } = await album(page, stamp);

  // Rows have no pencil (#464). Another track's row: its ⋯ menu's Rename… selects that track and opens its heading's
  // rename field; Enter saves.
  const row = sheet(page).getByRole("row", { name: first });
  await expect(row.getByRole("button", { name: /^Rename / })).toHaveCount(0);
  await row.getByRole("button", { name: `Actions for ${first}` }).click();
  await page.getByRole("menuitem", { name: "Rename…" }).click();
  await expect(page).toHaveURL(new RegExp(`track=${firstId}`));
  await expect(nameInput(page)).toHaveValue(first);
  await expect(page.getByText("Saves when you click away or press Enter · Esc cancels")).toBeVisible();
  await nameInput(page).fill(`  Night drive (alt) ${stamp} `);
  await saved(page, () => nameInput(page).press("Enter"));
  await expect(page.getByRole("heading", { level: 2, name: `Night drive (alt) ${stamp}` })).toBeVisible();

  // Back to the second track. The selected row's Rename… opens the heading's field too; Esc cancels.
  await sheet(page).getByRole("link", { name: second }).click();
  await expect(page).toHaveURL(new RegExp(`track=${secondId}`));
  await sheet(page).getByRole("button", { name: `Actions for ${second}` }).click();
  await page.getByRole("menuitem", { name: "Rename…" }).click();
  await expect(nameInput(page)).toHaveValue(second);
  await nameInput(page).press("Escape");
  await expect(nameInput(page)).toHaveCount(0);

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
  expect((await adminProjectTracks(projectId)).map((s) => s.title)).toEqual([`Night drive (alt) ${stamp}`, `Long way round ${stamp}`]);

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
  const { trackUrl, projectId, sharePath } = await engineerShares(page, title);
  const trackId = trackIdOf(trackUrl);
  // The owner's rename, captured (never sent), to replay with other sessions and titles.
  await page.getByRole("button", { name: `Rename ${title}` }).first().click();
  await nameInput(page).fill("Captured, never sent");
  const call = await captureAction(page, () => nameInput(page).press("Enter"));
  await page.reload();
  const callRename = async (p: Page, title: string) => {
    const r = (await replayAction(p.request, call, [{ trackId, title }])) as { ok: boolean; error?: string };
    return r.ok ? "ok" : r.error;
  };

  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/review\//);
  // A client can't reach the action: only studio pages use project-actions.ts, and the proxy sends a client
  // from them to /login (posted to their own review page, Next answers `{}`). This proves the proxy; the database's refusal is in pgTAP.
  await expect(callRename(client, "Client was here")).rejects.toThrow();

  const { ctx: ctx2, page: other } = await clientPage(browser);
  await signIn(other, DEV2);
  expect(await callRename(other, "Another studio was here")).toBe("You can't rename this track.");

  await expectOriginRefused(page.request, call, [{ trackId, title: "Cross-site was here" }]);
  // The owner's own request with a bad title is refused too.
  expect(await callRename(page, "x".repeat(201))).toBe("Track title must be 1–200 characters.");
  expect((await adminProjectTracks(projectId)).map((s) => s.title)).toEqual([title]);

  // The owner's same call works (so the refusals above weren't the request's fault).
  expect(await callRename(page, `${title} (final)`)).toBe("ok");
  expect((await adminProjectTracks(projectId)).map((s) => s.title)).toEqual([`${title} (final)`]);
  await ctx.close();
  await ctx2.close();
});

test("a single named like its project shows the title once, its status on the meta line, Rename in its ⋯ menu (#466)", async ({ page }) => {
  await signIn(page, DEV);
  const title = `Slow burn ${Date.now()}`;
  const path = await newProject(page, title);
  await page.goto(`${path}/tracks/new`);
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Mix").setInputFiles({ name: "slow burn.wav", mimeType: "audio/wav", buffer: wav(4) });
  await page.getByRole("button", { name: "Add track and upload" }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 30_000 });

  // The title once: the project's heading, no track heading row and no pencil; the status joins the meta line.
  await expect(page.getByRole("heading", { name: title })).toHaveCount(1);
  await expect(page.getByRole("button", { name: `Rename ${title}` })).toHaveCount(0);
  const meta = page.getByRole("heading", { level: 1, name: title }).locator("xpath=following-sibling::p[1]");
  await expect(meta.getByTestId("track-status")).toHaveText("In review");

  // Rename from the player's ⋯ menu: the track now differs from the project, so its heading row comes back.
  await page.getByRole("button", { name: `Actions for ${title}` }).click();
  await page.getByRole("menuitem", { name: "Rename track…" }).click();
  const dialog = page.getByRole("dialog", { name: "Rename track" });
  await expect(dialog.getByLabel("Track title")).toHaveValue(title);
  await dialog.getByLabel("Track title").fill("   ");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toContainText("Track title must be 1–200 characters.");
  await saved(page, async () => {
    await dialog.getByLabel("Track title").fill(`${title} (radio edit)`);
    await dialog.getByRole("button", { name: "Save" }).click();
  });
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { level: 2, name: `${title} (radio edit)` })).toBeVisible();
  await expect(page.getByRole("button", { name: `Rename ${title} (radio edit)` })).toBeVisible();
});

test("a single named like its project with no mix yet still has Rename track… in its ⋯ menu (#466 review)", async ({ page }) => {
  await signIn(page, DEV);
  const title = `No mix yet ${Date.now()}`;
  const track = await adminCreateTrack(DEV, title); // a project named like its one track, no version
  await page.goto(`/projects/${track.project_id}`);
  await expect(page.getByText("No mix uploaded yet")).toBeVisible();
  await expect(page.getByRole("button", { name: `Rename ${title}` })).toHaveCount(0);
  await page.getByRole("button", { name: `Actions for ${title}` }).click();
  await page.getByRole("menuitem", { name: "Rename track…" }).click();
  await expect(page.getByRole("dialog", { name: "Rename track" }).getByLabel("Track title")).toHaveValue(title);
});
