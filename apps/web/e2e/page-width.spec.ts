import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { adminCreateTrack } from "./tamper";
import { DEV } from "./users";

// One page width (#702, mockup A): the header keeps the 1280 shell on every page, and each one-column page is a 960
// column whose title starts at the wordmark's left edge, never centred under it.

async function left(page: Page, path: string) {
  await page.goto(path);
  const mark = await page.getByRole("banner").getByRole("link", { name: "Mixdown" }).boundingBox();
  const title = await page.getByRole("heading", { level: 1 }).boundingBox();
  const main = await page.getByRole("main").boundingBox();
  return { mark: mark!.x, title: title!.x, width: main!.width };
}

test("one-column pages start at the wordmark, 960 wide", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, DEV);
  const track = await adminCreateTrack(DEV, `Width ${Date.now()}`);
  for (const path of ["/profile", `/projects/${track.project_id}/delivery`, `/projects/${track.project_id}/record`]) {
    const at = await left(page, path);
    expect(at.title, path).toBe(at.mark);
    expect(at.width, path).toBe(960);
  }
  // The Projects page, for comparison: the same header, so nothing jumps between pages.
  const projects = await left(page, "/projects");
  expect(projects.title).toBe(projects.mark);
});
