import { expect, type Locator, type Page } from "@playwright/test";

// Shared by the specs that need a project or a track (#199). Every track lives in a project (ADR 0017).

export const PROJECT_URL = /\/projects\/[0-9a-f-]{36}$/;
/** A track selected on its project page (#246): where Add track, a new upload and the old track page land. */
export const TRACK_URL = /\/projects\/([0-9a-f-]{36})\?track=([0-9a-f-]{36})$/;

/** The track id in a TRACK_URL. */
export const trackIdOf = (url: string) => new URL(url).searchParams.get("track")!;
/** The project page's path (no track selected) for a TRACK_URL. */
export const projectPathOf = (url: string) => new URL(url).pathname;

/** Opens an item of the project page's ⋯ menu (#462): Edit details…, Approval record, Record client review…, Archive
 * project… or Delete project…. */
export async function projectMenu(page: Page, item: string) {
  await page.getByRole("button", { name: "Project actions" }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

/** Files as Playwright's setInputFiles takes them: paths, or names, types and bytes. */
export type TestFile = Parameters<Locator["setInputFiles"]>[0];

/** Opens the Projects page's New project dialog (#534) and returns it. */
export async function openNewProject(page: Page): Promise<Locator> {
  await page.goto("/projects");
  await page.getByRole("button", { name: "New project" }).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** New project from its dialog, without a first track; returns the project page's path. */
export async function newProject(page: Page, title: string, opts: { artist?: string; client?: string } = {}) {
  const dialog = await openNewProject(page);
  await dialog.getByLabel("Title", { exact: true }).fill(title);
  if (opts.artist) await dialog.getByLabel("Artist").fill(opts.artist);
  if (opts.client) await dialog.getByLabel(/^Client/).fill(opts.client);
  await dialog.getByRole("button", { name: "Create project" }).click();
  await expect(page).toHaveURL(PROJECT_URL);
  return new URL(page.url()).pathname;
}

/**
 * Opens the project page's Add tracks dialog (#534) with `files` in it and returns the dialog: from the header's Add
 * track, or from an empty project's Choose files, which opens it with the files picked.
 */
export async function openAddTracks(page: Page, files: TestFile): Promise<Locator> {
  const dialog = page.getByRole("dialog", { name: "Add tracks" });
  const add = page.getByRole("button", { name: "Add track", exact: true });
  if (await add.isVisible()) {
    await add.click();
    await dialog.getByTestId("add-files-input").setInputFiles(files);
  } else await page.getByTestId("empty-project-input").setInputFiles(files);
  await expect(dialog).toBeVisible();
  return dialog;
}

/**
 * Adds a track with its mix to the project page that's open, the way the engineer does (#534): Add tracks, the file,
 * its title, "Add 1 track". Waits on the new track (TRACK_URL) until its mix is in and plays; returns its id.
 */
export async function addTrack(page: Page, title: string, file: TestFile, { timeout = 30_000 } = {}) {
  await startTrack(page, title, file);
  await expect(page.getByRole("region", { name: "Mix" }).getByTestId("playback-tag")).toBeVisible({ timeout });
  return trackIdOf(page.url());
}

/** `addTrack` without waiting for the upload: on the new track (TRACK_URL) as its upload starts; returns its id. */
export async function startTrack(page: Page, title: string, file: TestFile) {
  const before = page.url();
  const dialog = await openAddTracks(page, file);
  await dialog.getByLabel(/^Title of track /).fill(title);
  await dialog.getByRole("button", { name: "Add 1 track" }).click();
  await expect(dialog).toBeHidden();
  await expect(page).not.toHaveURL(before, { timeout: 30_000 });
  await expect(page).toHaveURL(TRACK_URL);
  return trackIdOf(page.url());
}

/** A new empty project (artist and client as given), open on its page; returns its path. */
export async function openAddTrack(page: Page, opts: { artist?: string; client?: string } = {}) {
  return newProject(page, `Project ${Date.now()}`, opts);
}

/**
 * Opens the track's Upload vN dialog (#769) from the project page (#246) and picks `file` in it; returns the dialog, with
 * its Upload button still to press. With several tracks, `title` picks the track's row.
 */
export async function pickNextVersion(
  page: Page,
  n: number,
  file: { name: string; mimeType: string; buffer: Buffer },
  title?: string,
): Promise<Locator> {
  const label = n === 1 ? "Upload mix" : `Upload v${n}`; // a track with no mix yet uploads its first
  const button = page.getByRole("button", { name: title ? `${label} of ${title}` : new RegExp(`^${label} of `) });
  if (await button.isVisible()) await button.click();
  else {
    // On a phone a single's Upload is its ⋯ menu's first item (#105, mockup 105-b).
    await page.getByRole("button", { name: title ? `Actions for ${title}` : /^Actions for / }).click();
    await page.getByRole("menuitem", { name: `${label}…` }).click();
  }
  const dialog = page.getByRole("dialog", { name: title ? `${label} of ${title}` : new RegExp(`^${label} of `) });
  await dialog.getByTestId("add-files-input").setInputFiles(file);
  return dialog;
}

/** Uploads a new version the way the engineer does: `pickNextVersion`, then the dialog's Upload vN. */
export async function uploadNextVersion(...args: Parameters<typeof pickNextVersion>) {
  const dialog = await pickNextVersion(...args);
  await dialog.getByRole("button", { name: /^Upload (mix|v\d+)$/ }).click();
  await expect(dialog).toBeHidden();
}

/**
 * Waits until the clock has passed the second a presigned URL was signed in (its X-Amz-Date), so the next signing
 * gives a different URL. Usually no wait at all: the page was signed a while ago (#447).
 */
export async function untilNextSigningSecond(page: Page, signedUrl: string) {
  const d = new URL(signedUrl).searchParams.get("X-Amz-Date")!; // e.g. 20261204T212727Z
  const signedAt = Date.parse(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 11)}:${d.slice(11, 13)}:${d.slice(13)}`);
  const left = signedAt + 1_000 - Date.now();
  if (left > 0) await page.waitForTimeout(left + 50); // signatures are timestamped to the second
}
