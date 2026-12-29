import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { newProject } from "./projects";
import { createLinkIn, engineerShares } from "./share";
import { adminAddTrack, adminAddVersion, adminSql } from "./tamper";
import { DEV } from "./users";

// The ⋯ menu on each row of the Projects page (#615): the project page's dialogs, opened from the list. Who may do what
// is proved by the project page's tamper tests (projects.spec.ts, archive-project.spec.ts): the actions are the same.

const list = (page: Page) => page.getByRole("table", { name: "Projects" });
const rowOf = (page: Page, title: string) => list(page).getByRole("row", { name: title, exact: true });
const actions = (page: Page, title: string) => page.getByRole("button", { name: `Actions for ${title}`, exact: true });
const pick = async (page: Page, title: string, item: string) => {
  await actions(page, title).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
};
const unique = (name: string) => `${name} ${Date.now()}-${test.info().repeatEachIndex}`;

test("rename a project from its row, with the keyboard", { tag: "@webkit" }, async ({ page }) => {
  const title = unique("Row rename");
  await signIn(page, DEV);
  await newProject(page, title, { artist: "The Testers", client: "C.S." });
  await page.goto("/projects");

  // An empty project has nothing to share, and no review: neither item shows.
  await actions(page, title).focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem")).toHaveText(["Edit details…", "Archive project…", "Delete project…"]);
  await expect(page.getByRole("menuitem", { name: "Edit details…" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(actions(page, title)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Edit details…" })).toBeFocused();
  await page.keyboard.press("Enter");

  const dialog = page.getByRole("dialog", { name: "Edit details" });
  await expect(dialog.getByLabel("Title", { exact: true })).toHaveValue(title);
  await expect(dialog.getByLabel("Artist")).toHaveValue("The Testers");
  await expect(dialog.getByLabel(/^Client/)).toHaveValue("C.S.");
  await dialog.getByLabel("Title", { exact: true }).fill(`${title} B`);
  await dialog.getByLabel(/^Client/).fill("D.K.");
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(rowOf(page, title)).toHaveCount(0);
  await expect(rowOf(page, `${title} B`)).toBeVisible();
  await expect(actions(page, `${title} B`)).toBeFocused();
  await expect(page).toHaveURL("/projects");

  // Opened again, it holds what was saved.
  await pick(page, `${title} B`, "Edit details…");
  await expect(dialog.getByLabel("Title", { exact: true })).toHaveValue(`${title} B`);
  await expect(dialog.getByLabel(/^Client/)).toHaveValue("D.K.");
});

test("share a project from its row: the row moves to the client's turn as the dialog stays open", { tag: "@webkit" }, async ({ page }) => {
  const title = unique("Row share");
  await signIn(page, DEV);
  const projectId = (await newProject(page, title, { client: "C.S." })).split("/")[2];
  await adminAddVersion(DEV, await adminAddTrack(DEV, projectId, "Opener"), 1);
  await page.goto("/projects");
  await expect(rowOf(page, title)).toContainText("Next: share it with your client");

  await pick(page, title, "Share…");
  const dialog = page.getByRole("dialog", { name: "Share with your client" });
  await expect(dialog).toContainText(`One link for every track in ${title}`);
  await createLinkIn(dialog);
  await expect(dialog.getByLabel("Share link")).toHaveValue(/\/s\//);
  await expect(dialog.getByRole("button", { name: "Copy link" })).toBeFocused();
  // A setting saved on the live link shows in the open dialog.
  await dialog.getByRole("button", { name: "Edit the message" }).or(dialog.getByRole("button", { name: "Add a message" })).click();
  await dialog.getByRole("textbox", { name: "Message to C.S." }).fill("Loud, please");
  await dialog.getByRole("button", { name: "Save message" }).click();
  await expect(dialog.getByTestId("link-message-value")).toHaveText("Loud, please");
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
  await expect(rowOf(page, title)).toContainText("Not opened yet");
  // The row is a new one, in another group: focus still lands on its ⋯.
  await expect(actions(page, title)).toBeFocused();
  await expect(page).toHaveURL("/projects");

  // Again: the same link, with its settings.
  await pick(page, title, "Share…");
  await expect(dialog.getByLabel("Share link")).toHaveValue(/\/s\//);
  await expect(dialog.getByTestId("link-message-value")).toHaveText("Loud, please");
});

test("a row's menu links to the approval record once the project has a review", async ({ page }) => {
  const title = unique("Row record");
  await signIn(page, DEV);
  const projectId = (await newProject(page, title)).split("/")[2];
  await page.goto("/projects");
  await actions(page, title).click();
  await expect(page.getByRole("menuitem", { name: "Delete project…" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Approval record" })).toHaveCount(0);

  adminSql(`insert into public.review_submissions (project_id, actor_id, display_name)
            select id, created_by, 'J.M.' from public.projects where id = '${projectId}'`);
  await page.reload();
  await pick(page, title, "Approval record");
  await expect(page).toHaveURL(`/projects/${projectId}/record`);
});

test("archive a project from its row", { tag: "@webkit" }, async ({ page }) => {
  const title = unique("Row archive");
  await signIn(page, DEV);
  await newProject(page, title);
  await page.goto("/projects");

  await pick(page, title, "Archive project…");
  const dialog = page.getByRole("dialog", { name: `Archive ${title}?` });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(actions(page, title)).toBeFocused();

  await pick(page, title, "Archive project…");
  await dialog.getByRole("button", { name: "Archive" }).click();
  await expect(dialog).toBeHidden();
  await expect(rowOf(page, title)).toHaveCount(0);
  // Its ⋯ went with it: focus is on the list, not lost at the top of the page.
  await expect.poll(() => page.evaluate(() => document.activeElement?.contains(document.querySelector("table[aria-label=Projects]")) && document.activeElement !== document.body)).toBe(true);
  await page.goto("/projects/archived");
  const archived = page.getByRole("table", { name: "Archived projects" }).getByRole("row", { name: title });
  await expect(archived.getByRole("button", { name: `Unarchive ${title}` })).toBeVisible();
  await expect(archived.getByRole("button", { name: `Actions for ${title}` })).toHaveCount(0);
});

test("delete a project from its row, after counting what goes", { tag: "@webkit" }, async ({ page }) => {
  const { projectId } = await engineerShares(page, "Doomed track");
  const title = unique("Row delete");
  adminSql(`update public.projects set title = '${title}' where id = '${projectId}'`);
  await page.goto("/projects");

  await pick(page, title, "Delete project…");
  const dialog = page.getByRole("dialog", { name: `Delete ${title}?` });
  for (const count of ["1 track", "Doomed track", "1 version", "0 comments", "1 active share link"]) {
    await expect(dialog.getByTestId("delete-counts")).toContainText(count);
  }
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(actions(page, title)).toBeFocused();
  await expect(page).toHaveURL("/projects");

  await pick(page, title, "Delete project…");
  await dialog.getByLabel(/^Type .* to confirm$/).fill(title);
  await dialog.getByRole("button", { name: "Delete project" }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL("/projects");
  await expect(page.getByText(`Deleted ${title}.`, { exact: true })).toBeVisible();
  await expect(rowOf(page, title)).toHaveCount(0);
  expect(adminSql(`select count(*) from public.projects where id = '${projectId}'`).trim()).toBe("0");
});
