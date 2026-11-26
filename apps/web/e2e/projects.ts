import { expect, type Page } from "@playwright/test";

// Shared by the specs that need a project or a track (#199). Every song lives in a project (ADR 0017).

export const PROJECT_URL = /\/projects\/[0-9a-f-]{36}$/;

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
