import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { openNewProject, projectMenu, TRACK_URL } from "./projects";
import { clientPage, engineerShares, wav } from "./share";
import { DEV } from "./users";

// Heavy work shows the busy block (#812): a moving bar and a line naming the step, in the action row's place, until the
// next page has painted. The next page is held back each time, so a block that goes with the request would leave a gap.

test.describe.configure({ mode: "parallel" });

type Until = { selector: string; text: string; gone?: boolean };

/**
 * Watches every frame from the click on: the steps the block named, and how many frames after the first showed neither
 * the block nor what it was waiting for (`until`: an element with that text, or gone).
 */
async function watch(page: Page, until: Until) {
  await page.evaluate(({ selector, text, gone }) => {
    const w = { steps: [] as string[], gaps: 0, done: false };
    (window as unknown as { busyWatch: typeof w }).busyWatch = w;
    const tick = () => {
      const there = [...document.querySelectorAll(selector)].some((e) => e.textContent?.includes(text));
      if (there !== Boolean(gone)) return void (w.done = true);
      const block = document.querySelector<HTMLElement>("[data-testid=busy-block]");
      if (block?.checkVisibility() && block.querySelector("[role=progressbar]")) {
        const line = block.querySelector("[role=status]")!.textContent!;
        if (w.steps.at(-1) !== line) w.steps.push(line);
      } else if (w.steps.length > 0) w.gaps++;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, until);
  const read = () => page.evaluate(() => (window as unknown as { busyWatch: { steps: string[]; gaps: number; done: boolean } }).busyWatch);
  return async () => {
    await expect.poll(async () => (await read()).done, { timeout: 20_000 }).toBe(true);
    return read();
  };
}

/** Holds the app's own page loads of `path` (not its actions) back by a second. */
async function slowPage(page: Page, path: string | RegExp) {
  const url = (u: URL) => (typeof path === "string" ? u.pathname === path : path.test(u.pathname));
  await page.route(url, async (route) => {
    if (route.request().method() === "GET") await new Promise((r) => setTimeout(r, 1_000));
    await route.continue();
  });
}

const block = (page: Page) => page.getByTestId("busy-block");

test("New project, Add tracks, Delete track and Delete project stay busy until the next page shows", async ({ page }) => {
  test.slow(); // four flows and five uploads, each page held back
  const title = `Night drive ${Date.now()}`;
  await signIn(page, DEV);

  // New project: each step named once, the count in the bar, then "Opening…" until the project's heading is there.
  const dialog = await openNewProject(page);
  await dialog
    .getByTestId("add-files-input")
    .setInputFiles(["01 Headlights.wav", "02 Overpass.wav", "03 Coda.wav"].map((name) => ({ name, mimeType: "audio/wav", buffer: wav(1) })));
  await dialog.getByLabel("Title", { exact: true }).fill(title);
  await slowPage(page, /^\/projects\/[0-9a-f-]{36}$/);
  let watched = await watch(page, { selector: "h1", text: title });
  await dialog.getByRole("button", { name: "Create project and upload 3 tracks" }).click();
  await expect(block(page)).toContainText(`Opening ${title}…`);
  await expect(block(page)).toContainText("3 tracks made · uploads starting");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toHaveCount(0);
  await page.keyboard.press("Escape"); // still busy: it stays open
  await expect(dialog).toBeVisible();
  expect(await watched()).toMatchObject({ steps: [`Creating ${title}…`, "Making the tracks", `Opening ${title}…`], gaps: 0 });
  await expect(page).toHaveURL(TRACK_URL);
  await expect(page.getByRole("table", { name: "Tracks" }).getByText("v1", { exact: false })).toHaveCount(3, { timeout: 30_000 });

  // Add tracks: the dialog stays until the first new track is open.
  await page.getByRole("button", { name: "Add track", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add tracks" });
  await add.getByTestId("add-files-input").setInputFiles(["Reprise.wav", "Tag.wav"].map((name) => ({ name, mimeType: "audio/wav", buffer: wav(1) })));
  watched = await watch(page, { selector: "h2", text: "Reprise" });
  await add.getByRole("button", { name: "Add 2 tracks" }).click();
  expect(await watched()).toMatchObject({ steps: ["Making the tracks"], gaps: 0 });
  await expect(add).toBeHidden();
  await expect(page.getByRole("table", { name: "Tracks" }).getByText("v1", { exact: false })).toHaveCount(5, { timeout: 30_000 });

  // Delete track: the dialog stays until the page without the track is there.
  await page.getByRole("button", { name: "Actions for Coda" }).click();
  await page.getByRole("menuitem", { name: "Delete track…" }).click();
  const deleteTrack = page.getByRole("dialog", { name: "Delete Coda?" });
  await deleteTrack.getByLabel(/^Type .* to confirm$/).fill("Coda");
  watched = await watch(page, { selector: "tr[data-track-row]", text: "Coda", gone: true });
  await deleteTrack.getByRole("button", { name: "Delete track" }).click();
  expect(await watched()).toMatchObject({ steps: ["Deleting Coda…"], gaps: 0 });
  await expect(page.getByText("Deleted Coda.", { exact: true })).toBeVisible();
  await expect(page.locator("dialog[open]")).toHaveCount(0);

  // Delete project, until Projects is there.
  await slowPage(page, "/projects");
  await projectMenu(page, "Delete project…");
  await page.getByRole("dialog", { name: `Delete ${title}?` }).getByLabel(/^Type .* to confirm$/).fill(title);
  watched = await watch(page, { selector: "h1", text: "Projects" });
  await page.getByRole("button", { name: "Delete project" }).click();
  expect(await watched()).toMatchObject({ steps: [`Deleting ${title} and its 4 tracks…`], gaps: 0 });
  await expect(page.getByText(`Deleted ${title}.`, { exact: true })).toBeVisible();
});

test("Listen on a link and Release files stay busy until the next page shows", async ({ page, browser }) => {
  const { projectUrl, sharePath } = await engineerShares(page, `Slack water ${Date.now()}`);

  // The landing's heading names the studio, the review page's the project ("Project …").
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await slowPage(client, /^\/review\//);
  let watched = await watch(client, { selector: "h1", text: "Project " });
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  expect(await watched()).toMatchObject({ steps: ["Opening the mixes…"], gaps: 0 });
  await ctx.close();

  const delivery = `${projectUrl}/delivery`;
  await page.goto(delivery);
  await page.getByRole("radio", { name: /Free download/ }).check();
  await slowPage(page, new URL(delivery).pathname);
  watched = await watch(page, { selector: "h1", text: "Release files", gone: true });
  await page.getByRole("button", { name: /^Release/ }).click();
  expect(await watched()).toMatchObject({ steps: ["Releasing 1 track…"], gaps: 0 });
  await expect(page.getByRole("heading", { level: 1, name: "Delivery" })).toBeVisible();
});

test("with reduced motion the bar fades in place instead of sweeping", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signIn(page, DEV);
  const dialog = await openNewProject(page);
  await dialog.getByLabel("Title", { exact: true }).fill(`Still ${Date.now()}`);
  await slowPage(page, /^\/projects\/[0-9a-f-]{36}$/);
  await dialog.getByRole("button", { name: "Create project" }).click();
  const bar = block(page).getByRole("progressbar");
  await expect(bar).toBeVisible();
  const look = await bar.evaluate((e) => {
    const fill = e.firstElementChild!;
    return { animation: getComputedStyle(fill).animationName, full: fill.clientWidth === e.clientWidth };
  });
  expect(look).toEqual({ animation: "busy-fade", full: true });
});
