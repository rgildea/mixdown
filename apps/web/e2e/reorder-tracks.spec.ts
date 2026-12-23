import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { projectMenu } from "./projects";
import { clientPage, engineerShares } from "./share";
import { adminProjectTracks, adminSql, captureAction, expectOriginRefused, replayAction } from "./tamper";
import { DEV2 } from "./users";
import { moveCancelled, pickedUp } from "./reorder";

// Reorder the tracks of a project (#261, ADR 0016): a drag handle on every row (no mode) lifts the row and leaves an
// empty slot; a drop saves the whole order at once, the numbers follow, and Undo puts it back. The keyboard picks up with Space, moves with the arrows and drops
// with Space. Clients see the new order. The refused test replays the reorderTracks Server Action (ADR 0022).

const sheet = (page: Page) => page.getByRole("table", { name: "Tracks" });
/** Track titles as the sheet lists them, top to bottom. */
const order = (page: Page) =>
  sheet(page)
    .locator("tbody > tr")
    .evaluateAll((rows) => rows.map((r) => r.getAttribute("aria-label")).filter((l) => l && !l.startsWith("Change requests on ")));
/** Space has picked a row up: wait until it's lifted and the arrows work (an arrow pressed before that is ignored). */
async function lifted(page: Page, text: string) {
  await expect(page.locator("[data-lifted]")).toHaveCount(1);
  await pickedUp(page, text);
}
/** Holds back (or with `abort`, fails) every Server Action call `page` makes until `unrouteAll`. */
const onActions = (page: Page, act: "hold" | "abort") =>
  page.route("**/*", async (route) => {
    const r = route.request();
    if (r.method() !== "POST" || !r.headers()["next-action"]) return route.fallback();
    if (act === "abort") return route.abort();
    await new Promise((done) => setTimeout(done, 1500));
    await route.fallback();
  });
/** Drops the focused handle's track one place up (`-1`) or down (`1`) with the keyboard. */
async function nudge(page: Page, track: string, from: number, by: -1 | 1) {
  await page.getByRole("button", { name: `Move ${track}` }).focus();
  await page.keyboard.press("Space");
  await lifted(page, `${track}: 0${from} of 03.`);
  await page.keyboard.press(by < 0 ? "ArrowUp" : "ArrowDown");
  await expect(page.getByText(`${track}: 0${from + by} of 03.`, { exact: true })).toBeAttached();
  await page.keyboard.press("Space");
}
const dbOrder = async (projectId: string) => (await adminProjectTracks(projectId)).map((s) => s.title);

/** A project with tracks Opener (with a mix and a share link), Middle and Closer (no mix yet). */
async function threeTracks(page: Page) {
  const shared = await engineerShares(page, "Opener");
  for (const title of ["Middle", "Closer"]) {
    adminSql(
      `insert into public.tracks (workspace_id, created_by, title, project_id)
       select workspace_id, created_by, '${title}', id from public.projects where id = '${shared.projectId}'`,
    );
  }
  await page.reload();
  await expect.poll(() => order(page)).toEqual(["Opener", "Middle", "Closer"]);
  // Bring the rows into view for the mouse: nothing scrolls there by itself since sharing moved to the header (#463).
  await sheet(page).evaluate((el) => el.scrollIntoView({ block: "start" }));
  return shared;
}

test("the engineer drags a track to a new place, undoes it, and moves one with the keyboard; the client sees the order", async ({ page, browser }) => {
  // Temporary (#914): a changed line, to time the repeats.
  const { projectId, sharePath } = await threeTracks(page);

  // Drag Closer by its handle to above Opener. While it's held, the row is lifted and an empty slot keeps its place.
  const handle = page.getByRole("button", { name: "Move Closer" });
  const from = (await handle.boundingBox())!;
  const firstRow = (await sheet(page).getByRole("row", { name: "Opener" }).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, firstRow.y + 6, { steps: 8 });
  await expect(sheet(page).getByRole("row", { name: "Closer" })).toHaveClass(/reorder-slot/);
  await page.mouse.up();

  const notice = page.getByRole("status").filter({ hasText: "Your client sees the new order." });
  await expect(notice).toHaveText(/Moved Closer to 01\. Your client sees the new order\./);
  await expect.poll(() => order(page)).toEqual(["Closer", "Opener", "Middle"]);
  await expect(sheet(page).getByRole("row", { name: "Closer" })).not.toHaveClass(/reorder-slot/);
  // No "Moved from" line in the row any more (it changed the row's height); the numbers follow.
  await expect(sheet(page).getByRole("row", { name: "Closer" })).not.toContainText("Moved from");
  await expect(sheet(page).getByRole("row", { name: "Middle" })).toContainText("03");
  await expect.poll(() => dbOrder(projectId)).toEqual(["Closer", "Opener", "Middle"]);
  // The page refreshes from the server, so the open track's heading and Record client review follow: Opener is now 02.
  await expect(page.getByRole("heading", { name: /^02\s*Opener/ })).toBeVisible();
  await projectMenu(page, "Record client review…");
  await expect(page.getByRole("dialog").getByRole("list", { name: "Tracks" })).toContainText(/02\s*Opener/);
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();

  // Undo puts it back. While a save is on its way the handles are busy and ignore a move, so the next one always
  // starts from the saved order: the save is held back for a moment here.
  await onActions(page, "hold");
  await notice.getByRole("button", { name: "Undo" }).click();
  const middle = page.getByRole("button", { name: "Move Middle" });
  await expect(middle).toHaveAttribute("aria-disabled", "true");
  await middle.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Space");
  await expect(middle).not.toHaveAttribute("aria-disabled", "true");
  await page.unrouteAll();
  await expect.poll(() => order(page)).toEqual(["Opener", "Middle", "Closer"]);
  expect(await dbOrder(projectId)).toEqual(["Opener", "Middle", "Closer"]);

  // Keyboard: Space picks Opener up, two arrows down, Space drops it last; Escape on another cancels.
  await page.getByRole("button", { name: "Move Middle" }).focus();
  await page.keyboard.press("Space");
  await lifted(page, "Middle: 02 of 03.");
  await page.keyboard.press("ArrowUp");
  // Each step is read out (and waited for: the next key acts on the moved row).
  const said = (text: string) => expect(page.getByText(text, { exact: true })).toBeAttached();
  await said("Middle: 01 of 03.");
  await page.keyboard.press("Escape");
  await moveCancelled(page, middle, "Middle stays where it was.");
  await page.getByRole("button", { name: "Move Opener" }).focus();
  await page.keyboard.press("Space");
  await lifted(page, "Opener: 01 of 03.");
  await page.keyboard.press("ArrowDown");
  await said("Opener: 02 of 03.");
  await page.keyboard.press("ArrowDown");
  await said("Opener: 03 of 03.");
  await page.keyboard.press("Space");
  await expect.poll(() => dbOrder(projectId)).toEqual(["Middle", "Closer", "Opener"]);
  await expect(page.getByRole("button", { name: "Move Opener" })).toBeFocused();

  // After a reload the order holds, and the client's review link lists the same order.
  await page.reload();
  await expect.poll(() => order(page)).toEqual(["Middle", "Closer", "Opener"]);
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/review\//);
  await expect.poll(() => order(client)).toEqual(["Middle", "Closer", "Opener"]);
  await expect(client.getByRole("button", { name: /^Move / })).toHaveCount(0);
  await ctx.close();
});

test("Move up and Move down in a track's ⋯ menu move it one place, by click only (#699)", async ({ page }) => {
  const { projectId } = await threeTracks(page);
  const menu = (track: string) => sheet(page).getByRole("button", { name: `Actions for ${track}` });
  const items = () => page.getByRole("menuitem", { name: /^Move (up|down)$/ });

  // The last track has no Move down, the first no Move up.
  await menu("Closer").click();
  await expect(items()).toHaveText(["Move up"]);
  await page.getByRole("menuitem", { name: "Move up" }).click();
  await expect.poll(() => order(page)).toEqual(["Opener", "Closer", "Middle"]);
  // Said and shown as a drop is: the notice (with Undo) and the same words for a screen reader.
  await expect(page.getByRole("status").filter({ hasText: "Your client sees the new order." })).toHaveText(
    /Moved Closer to 02\. Your client sees the new order\./,
  );
  await expect(page.getByText("Moved Closer to 02.", { exact: true })).toBeAttached();
  await expect.poll(() => dbOrder(projectId)).toEqual(["Opener", "Closer", "Middle"]);
  // Focus stays on the moved track's ⋯, though its row moved.
  await expect(menu("Closer")).toBeFocused();

  await menu("Opener").click();
  await expect(items()).toHaveText(["Move down"]);
  await page.getByRole("menuitem", { name: "Move down" }).click();
  await expect.poll(() => order(page)).toEqual(["Closer", "Opener", "Middle"]);
  await expect(page.getByText("Moved Opener to 02.", { exact: true })).toBeAttached();
  await expect.poll(() => dbOrder(projectId)).toEqual(["Closer", "Opener", "Middle"]);
  await expect(menu("Opener")).toBeFocused();

  // A middle track has both. A refused save puts the track back, and focus stays on its ⋯.
  await menu("Opener").click();
  await expect(items()).toHaveText(["Move up", "Move down"]);
  await onActions(page, "abort");
  await page.getByRole("menuitem", { name: "Move down" }).click();
  await expect(page.getByText("Couldn't reach the server. Try again.").first()).toBeVisible();
  await page.unrouteAll();
  await expect.poll(() => order(page)).toEqual(["Closer", "Opener", "Middle"]);
  await expect(menu("Opener")).toBeFocused();
});

test("reordering tracks refreshes the page, and the same <audio> keeps playing (#288, ADR 0022)", async ({ page }) => {
  const { projectId } = await threeTracks(page);
  // Tag the page and the audio element: a reload or a re-mounted player would lose the tags.
  await page.evaluate(() => ((window as unknown as { __probe: boolean }).__probe = true));
  const audio = page.locator("audio");
  const state = () => audio.evaluate((a: HTMLAudioElement) => ({ at: a.currentTime, paused: a.paused, src: a.currentSrc, probe: a.dataset.probe }));
  await audio.evaluate((a: HTMLAudioElement) => {
    a.dataset.probe = "same";
    return a.play();
  });
  await expect.poll(async () => (await state()).paused).toBe(false);
  const before = await state();
  const saved = page.waitForResponse((r) => r.request().method() === "POST" && !!r.request().headers()["next-action"]);
  await nudge(page, "Closer", 3, -1);
  expect((await saved).status()).toBe(200);
  await expect.poll(() => dbOrder(projectId)).toEqual(["Opener", "Closer", "Middle"]);
  // The audio playing on for a second past the save shows nothing reloaded (a reload would stop it at 0); then
  // check it's the same element and page (#447: this replaces a fixed 1.5 s wait). Counted from after the save.
  const savedAt = (await state()).at;
  await expect.poll(async () => (await state()).at).toBeGreaterThan(savedAt + 1);
  const after = await state();
  expect(await page.evaluate(() => (window as unknown as { __probe?: boolean }).__probe)).toBe(true);
  expect(after).toMatchObject({ paused: false, src: before.src, probe: "same" });
  expect(after.at).toBeGreaterThan(before.at);

  // A save that fails puts the sheet back to the saved order, with the error.
  await onActions(page, "abort");
  await nudge(page, "Opener", 1, 1);
  await expect(page.getByText("Couldn't reach the server. Try again.").first()).toBeVisible();
  await page.unrouteAll();
  await expect.poll(() => order(page)).toEqual(["Opener", "Closer", "Middle"]);
  expect(await dbOrder(projectId)).toEqual(["Opener", "Closer", "Middle"]);
  await audio.evaluate((a: HTMLAudioElement) => a.pause());
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("a finger on the handle lifts the track and drags it; the list doesn't scroll away under it", async ({ page }) => {
    const { projectId } = await threeTracks(page);
    const handle = (await page.getByRole("button", { name: "Move Closer" }).boundingBox())!;
    const top = (await sheet(page).getByRole("row", { name: "Opener" }).boundingBox())!;
    const scrollBefore = await page.evaluate(() => window.scrollY);
    const cdp = await page.context().newCDPSession(page);
    const x = handle.x + handle.width / 2;
    const y0 = handle.y + handle.height / 2;
    const y1 = top.y + 6;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: y0 }] });
    for (let i = 1; i <= 12; i++) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y0 + ((y1 - y0) * i) / 12 }] });
    }
    await expect(sheet(page).getByRole("row", { name: "Closer" })).toHaveClass(/reorder-slot/);
    expect(await page.evaluate(() => window.scrollY)).toBe(scrollBefore);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect.poll(() => order(page)).toEqual(["Closer", "Opener", "Middle"]);
    await expect.poll(() => dbOrder(projectId)).toEqual(["Closer", "Opener", "Middle"]);
  });
});

test("a client, another studio, a cross-origin request and a stale list can't reorder", async ({ page, browser }) => {
  const { projectId, sharePath } = await threeTracks(page);
  const ids = (await adminProjectTracks(projectId)).map((s) => s.id);
  const reversed = [...ids].reverse();
  // The owner's drop, captured (never sent), to replay with other sessions and lists.
  const call = await captureAction(page, () => nudge(page, "Closer", 3, -1));
  await page.reload();
  const put = async (p: Page, trackIds: string[]) => {
    const r = (await replayAction(p.request, call, [{ projectId, trackIds }])) as { ok: boolean; error?: string };
    return r.ok ? "ok" : r.error;
  };

  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/review\//);
  // A client can't reach the action: only studio pages use project-actions.ts, and the proxy sends a client
  // from them to /login (posted to their own review page, Next answers `{}`). This proves the proxy; the database's refusal is in pgTAP.
  await expect(put(client, reversed)).rejects.toThrow();

  const { ctx: ctx2, page: other } = await clientPage(browser);
  await signIn(other, DEV2);
  expect(await put(other, reversed)).toBe("You can't reorder this project's tracks.");

  await expectOriginRefused(page.request, call, [{ projectId, trackIds: reversed }]);
  // A list missing a track (a page loaded before a track was added) is refused.
  expect(await put(page, reversed.slice(1))).toBe("The track list changed. Reload and try again.");
  expect(await put(page, ["nope"])).toBe("Invalid request.");
  expect(await dbOrder(projectId)).toEqual(["Opener", "Middle", "Closer"]);

  // The owner's same call works (so the refusals above weren't the request's fault).
  expect(await put(page, reversed)).toBe("ok");
  expect(await dbOrder(projectId)).toEqual(["Closer", "Middle", "Opener"]);
  await ctx.close();
  await ctx2.close();
});
