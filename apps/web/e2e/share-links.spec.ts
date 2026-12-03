import { expect, test } from "@playwright/test";
import { signIn } from "./mailpit";
import { adminCreateTrack } from "./tamper";
import { DEV } from "./users";
import { clientPage } from "./share";


test("create, copy, re-copy after reload, revoke, and recreate a share link", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await signIn(page, DEV);
  const track = await adminCreateTrack(DEV, `Shared ${Date.now()}`);
  await page.goto(`/projects/${track.project_id}`); // the link lives on the project page (#20)

  const panel = page.getByRole("region", { name: "Share with client" });
  await panel.getByRole("button", { name: "Create share link" }).click();
  const field = panel.getByLabel("Share link");
  await expect(field).toHaveValue(/\/s\/[A-Za-z0-9_-]{32}$/);
  const url1 = await field.inputValue();

  await panel.getByRole("button", { name: "Copy link" }).click();
  await expect(panel.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url1);

  await page.reload(); // the engineer can come back and copy the same link later
  await expect(panel.getByLabel("Share link")).toHaveValue(url1);

  page.once("dialog", (d) => d.accept());
  await panel.getByRole("button", { name: "Revoke" }).click();
  await expect(panel.getByRole("button", { name: "Create share link" })).toBeVisible();

  await panel.getByRole("button", { name: "Create share link" }).click();
  await expect(field).toHaveValue(/\/s\/[A-Za-z0-9_-]{32}$/);
  expect(await field.inputValue()).not.toBe(url1); // revoked link isn't reused
});

test("cancelling the revoke confirmation keeps the link", async ({ page }) => {
  await signIn(page, DEV);
  const track = await adminCreateTrack(DEV, `Keep ${Date.now()}`);
  await page.goto(`/projects/${track.project_id}`); // the link lives on the project page (#20)
  const panel = page.getByRole("region", { name: "Share with client" });
  await panel.getByRole("button", { name: "Create share link" }).click();
  const url = await panel.getByLabel("Share link").inputValue();

  page.once("dialog", (d) => d.dismiss());
  await panel.getByRole("button", { name: "Revoke" }).click();
  await page.reload();
  await expect(panel.getByLabel("Share link")).toHaveValue(url);
});

test("Revoke on a stale card revokes only the link it shows, never a newer one (#380)", async ({ page, context, browser }) => {
  await signIn(page, DEV);
  const track = await adminCreateTrack(DEV, `Stale revoke ${Date.now()}`);
  const projectUrl = `/projects/${track.project_id}`;
  await page.goto(projectUrl);
  const panel = page.getByRole("region", { name: "Share with client" });
  await panel.getByRole("button", { name: "Create share link" }).click();
  await expect(panel.getByLabel("Share link")).toHaveValue(/\/s\//);
  const url1 = await panel.getByLabel("Share link").inputValue();

  // Another tab revokes that link and makes a new one, which goes to the client.
  const other = await context.newPage();
  await other.goto(projectUrl);
  const otherPanel = other.getByRole("region", { name: "Share with client" });
  other.once("dialog", (d) => d.accept());
  await otherPanel.getByRole("button", { name: "Revoke" }).click();
  await otherPanel.getByRole("button", { name: "Create share link" }).click();
  await expect(otherPanel.getByLabel("Share link")).toHaveValue(/\/s\//);
  const url2 = await otherPanel.getByLabel("Share link").inputValue();
  expect(url2).not.toBe(url1);
  await other.close();

  // Revoke on the first tab's card (still showing the old link) is refused, and the new link stays live.
  page.once("dialog", (d) => d.accept());
  await panel.getByRole("button", { name: "Revoke" }).click();
  await expect(panel.getByText("This link was already revoked. Reload the page.")).toBeVisible();
  await page.reload();
  await expect(panel.getByLabel("Share link")).toHaveValue(url2);

  const { ctx, page: client } = await clientPage(browser);
  await client.goto(new URL(url2).pathname);
  await expect(client.getByRole("button", { name: "Listen" })).toBeVisible();
  await ctx.close();
});
