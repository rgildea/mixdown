import { expect, test, type Page } from "@playwright/test";
import { clientPage, engineerShares, wav } from "./share";
import { uploadNextVersion } from "./projects";

// Comments across versions (#102, mockup A): a switch on the Comments header between This version, All versions
// (grouped by version, newest first) and Open (every unresolved comment, with its version). One test per view.

const region = (page: Page) => page.getByRole("region", { name: "Comments" });
const rows = (page: Page) => region(page).getByRole("listitem");
const row = (page: Page, text: string) => rows(page).filter({ hasText: text });
const views = (page: Page) => region(page).getByRole("group", { name: "Show comments" });
const view = (page: Page, name: "This version" | "All versions" | "Open") =>
  views(page).getByRole("button", { name: new RegExp(`^${name} \\d+$`) });

/** Posts a comment at the playhead through the composer, giving a name if asked for one. */
async function post(page: Page, text: string, name = "R.G.") {
  const composer = page.getByLabel("Comment", { exact: true });
  await composer.focus();
  await expect(page.getByTestId("draft-time")).toBeVisible();
  const nameField = page.getByLabel("Your name");
  if (await nameField.isVisible()) await nameField.fill(name);
  await composer.fill(text);
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(row(page, text)).toHaveCount(1);
}

/** A shared track with two comments on v1 (one resolved), then v2 uploaded: the studio is left on v2. */
async function twoVersions(page: Page, title: string) {
  const shared = await engineerShares(page, `${title} ${Date.now()}`);
  await post(page, "Intro feels long");
  await post(page, "Bass is muddy");
  await row(page, "Intro feels long").getByRole("button", { name: "Resolve" }).click();
  await expect(row(page, "Intro feels long").getByTestId("resolved-flag")).toBeVisible();
  await uploadNextVersion(page, 2, { name: "vocal up.wav", mimeType: "audio/wav", buffer: wav(6) });
  await expect(page.getByRole("region", { name: "Mix" })).toContainText("vocal up", { timeout: 30_000 });
  return shared;
}

test("This version: a new version starts empty, with a link to the earlier comments (#102)", async ({ page }) => {
  await twoVersions(page, "This version");
  await expect(view(page, "This version")).toHaveAttribute("aria-pressed", "true");
  await expect(view(page, "This version")).toHaveText("This version 0");
  await expect(view(page, "All versions")).toHaveText("All versions 2");
  await expect(view(page, "Open")).toHaveText("Open 1");
  await expect(region(page)).toContainText("No comments on v2 yet.");

  await post(page, "Snare still loud");
  await expect(rows(page)).toHaveCount(1);
  await expect(view(page, "This version")).toHaveText("This version 1");
  await expect(view(page, "Open")).toHaveText("Open 2");

  // The page's own reload keeps the default: This version.
  await page.reload();
  await expect(view(page, "This version")).toHaveAttribute("aria-pressed", "true");
  await expect(rows(page)).toHaveCount(1);
});

test("All versions: grouped newest first; Show resolved works there; an older comment's time keeps the player's version (#102)", async ({
  page,
}) => {
  await twoVersions(page, "All versions");
  await region(page).getByRole("button", { name: "See 2 on earlier versions" }).click();
  await expect(view(page, "All versions")).toHaveAttribute("aria-pressed", "true");
  const labels = region(page).getByRole("heading", { level: 3 });
  // v2 has no comments yet, so only v1's group; its label says it's not the version in the player.
  await expect(labels).toHaveCount(1);
  await expect(labels.first()).toHaveAccessibleName("v1 · client mix 2 comments");
  await expect(rows(page)).toHaveCount(2);

  await post(page, "Snare still loud");
  await expect(labels).toHaveCount(2);
  await expect(labels.first()).toHaveAccessibleName("v2 · vocal up · Current · In the player 1 comment");

  // Show resolved off hides v1's resolved comment here too.
  await page.getByTestId("show-resolved").click();
  await expect(rows(page)).toHaveCount(2);
  await expect(row(page, "Intro feels long")).toHaveCount(0);
  await expect(region(page)).toContainText("1 resolved comment hidden");

  // An older comment's time seeks the version in the player: it stays on v2.
  await row(page, "Bass is muddy").getByRole("button", { name: /^Seek to / }).click();
  await expect(page.getByRole("region", { name: "Mix" })).toContainText("vocal up");
  await expect(page).not.toHaveURL(/[?&]v=1\b/);
});

test("Open: the client sees every open comment with its version; the studio resolves one there and can undo (#102)", async ({
  page,
  browser,
}) => {
  const { sharePath } = await twoVersions(page, "Open");
  await post(page, "Snare still loud");

  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);
  await view(client, "Open").click();
  // Newest version first, each with its version tag; the resolved one isn't listed, and there's no Show resolved.
  await expect(rows(client)).toHaveCount(2);
  await expect(rows(client).nth(0)).toContainText("Snare still loud");
  await expect(rows(client).nth(0).getByTestId("comment-version")).toHaveText("v2");
  await expect(rows(client).nth(1).getByTestId("comment-version")).toHaveText("v1");
  await expect(client.getByTestId("show-resolved")).toHaveCount(0);
  await ctx.close();

  // The studio resolves from Open: Undo shows in its place, then the line goes.
  await view(page, "Open").click();
  await row(page, "Bass is muddy").getByRole("button", { name: "Resolve" }).click();
  const undo = page.getByTestId("resolved-undo");
  await expect(undo).toContainText("Bass is muddy");
  await undo.getByRole("button", { name: "Undo" }).click();
  await expect(row(page, "Bass is muddy").getByRole("button", { name: "Resolve" })).toBeVisible();
  await expect(view(page, "Open")).toHaveText("Open 2");

  await row(page, "Bass is muddy").getByRole("button", { name: "Resolve" }).click();
  await expect(page.getByTestId("resolved-undo")).toBeVisible();
  await expect(page.getByTestId("resolved-undo")).toHaveCount(0, { timeout: 10_000 });
  await expect(rows(page)).toHaveCount(1);
  await expect(view(page, "Open")).toHaveText("Open 1");
  await row(page, "Snare still loud").getByRole("button", { name: "Resolve" }).click();
  await expect(region(page)).toContainText("No open comments on any version. Everything has been resolved.", { timeout: 10_000 });
});
