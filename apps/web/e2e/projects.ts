import { expect, type Page } from "@playwright/test";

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

/** New project from the form, without a first track; returns the project page's path. */
export async function newProject(page: Page, title: string, opts: { artist?: string; client?: string } = {}) {
  await page.goto("/projects/new");
  await page.getByLabel("Title", { exact: true }).fill(title);
  if (opts.artist) await page.getByLabel("Artist").fill(opts.artist);
  if (opts.client) await page.getByLabel(/^Client/).fill(opts.client);
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page).toHaveURL(PROJECT_URL);
  return new URL(page.url()).pathname;
}

/** A new empty project, then its Add a track form (fields "Track title" and "Mix file", "Add track and upload"). */
export async function openAddTrack(page: Page, opts: { artist?: string; client?: string } = {}) {
  const path = await newProject(page, `Project ${Date.now()}`, opts);
  await page.goto(`${path}/tracks/new`);
  return path;
}

/**
 * Uploads a new version from the project page (#246) the way the engineer does: the track's "Upload vN" button opens
 * the file chooser and the upload starts. With several tracks, `title` picks the track's row.
 */
export async function uploadNextVersion(
  page: Page,
  n: number,
  file: { name: string; mimeType: string; buffer: Buffer },
  title?: string,
) {
  const chooser = page.waitForEvent("filechooser");
  const label = n === 1 ? "Upload mix" : `Upload v${n}`; // a track with no mix yet uploads its first
  const button = page.getByRole("button", { name: title ? `${label} of ${title}` : new RegExp(`^${label} of `) });
  if (await button.isVisible()) await button.click();
  else {
    // On a phone a single's Upload is its ⋯ menu's first item (#105, mockup 105-b).
    await page.getByRole("button", { name: title ? `Actions for ${title}` : /^Actions for / }).click();
    await page.getByRole("menuitem", { name: `${label}…` }).click();
  }
  await (await chooser).setFiles(file);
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
