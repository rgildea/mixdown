import { expect, test, type Page } from "@playwright/test";
import { requestMagicLink, signIn } from "./mailpit";
import { adminAddTrack, adminCreateTrack } from "./tamper";
import { DEV, DEV2 } from "./users";
import { addTrack as addTrackOnPage, newProject, openAddTrack, openAddTracks, openNewProject, projectPathOf, startTrack, TRACK_URL, trackIdOf, untilNextSigningSecond, uploadNextVersion } from "./projects";
import { heard, heardPlaying } from "./heard";

// The studio's project page around one player (#246, mockup A): the selected track plays on top, the track sheet sits
// beneath it, then that track's comments.

/** Valid 16-bit stereo 44.1 kHz WAV of silence. */
function wav(seconds: number): Buffer {
  const data = 44100 * 4 * seconds;
  const b = Buffer.alloc(44 + data);
  b.write("RIFF", 0); b.writeUInt32LE(36 + data, 4); b.write("WAVE", 8);
  b.write("fmt ", 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(44100, 24); b.writeUInt32LE(44100 * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(data, 40);
  return b;
}

async function uploadTrack(page: Page, title: string) {
  await openAddTrack(page, { artist: "P.B." });
  await addTrackOnPage(page, title, { name: "playback test.wav", mimeType: "audio/wav", buffer: wav(8) });
  return page.url();
}

/** Adds a track with a `seconds`-long mix to the project at `path`; lands on the project page with it selected. */
async function addTrack(page: Page, path: string, title: string, seconds: number) {
  await page.goto(path);
  return addTrackOnPage(page, title, { name: `${title}.wav`, mimeType: "audio/wav", buffer: wav(seconds) });
}

const audio = (page: Page) => page.locator("audio");
const duration = (page: Page) => audio(page).evaluate((a: HTMLAudioElement) => a.duration);
const versionRegion = (page: Page) => page.getByRole("region", { name: "Mix" });
const sheet = (page: Page) => page.getByRole("table", { name: "Tracks" });

test("after upload, the project page plays the mix", async ({ page }) => {
  const title = `Playback ${Date.now()}`;
  await signIn(page, DEV);
  await uploadTrack(page, title);

  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await expect(page.getByText(/P\.B\. · 1 track/)).toBeVisible();
  await expect(versionRegion(page)).toContainText("playback test");
  // A single has no track sheet: its Upload and ⋯ sit in the player.
  await expect(sheet(page)).toHaveCount(0);
  await expect(versionRegion(page).getByRole("button", { name: `Upload v2 of ${title}` })).toBeVisible();
  await expect(versionRegion(page).getByRole("button", { name: `Actions for ${title}` })).toBeVisible();

  // The browser loads and decodes the file: duration comes from the WAV itself.
  await expect.poll(() => duration(page), { timeout: 15_000 }).toBeCloseTo(8, 0);
  // And it actually plays (time advances). Muted so autoplay policy allows it.
  await audio(page).evaluate((a: HTMLAudioElement) => { a.muted = true; return a.play(); });
  await expect.poll(() => audio(page).evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThan(0.2);
});

test("playback uses a short-lived signed URL that supports seeking, fresh on every load", async ({ page }) => {
  await signIn(page, DEV);
  const url = await uploadTrack(page, `Signed ${Date.now()}`);

  const src1 = (await audio(page).getAttribute("src"))!;
  const signed = new URL(src1);
  expect(signed.searchParams.get("X-Amz-Expires")).toBe("3600");
  expect(signed.searchParams.get("X-Amz-Signature")).toBeTruthy();

  // Range requests work (needed for seeking); the unsigned URL is refused (bucket is private).
  const ranged = await page.request.get(src1, { headers: { range: "bytes=0-1023" } });
  expect(ranged.status()).toBe(206);
  const unsigned = await page.request.get(`${signed.origin}${signed.pathname}`);
  expect(unsigned.status()).toBe(403);

  await untilNextSigningSecond(page, src1);
  await page.goto(url);
  const src2 = (await audio(page).getAttribute("src"))!;
  expect(src2).not.toBe(src1);
});

test("a track without a mix says so, and its first mix uploads from there", async ({ page }) => {
  await signIn(page, DEV);
  const title = `No mix ${Date.now()}`;
  const track = await adminCreateTrack(DEV, title);
  await page.goto(`/projects/${track.project_id}?track=${track.id}`);
  await expect(page.getByText("No mix uploaded yet")).toBeVisible();
  await expect(audio(page)).toHaveCount(0);

  await uploadNextVersion(page, 1, { name: "first.wav", mimeType: "audio/wav", buffer: wav(2) }, title);
  await expect(versionRegion(page)).toContainText("first", { timeout: 30_000 });
  await expect(audio(page)).toHaveCount(1);
  await expect(page.getByRole("button", { name: `Upload v2 of ${title}` })).toBeVisible();
});

test("another workspace's track or project is a 404, same as a missing one", async ({ page }) => {
  await signIn(page, DEV);
  const foreign = await adminCreateTrack(DEV2, `dev2 private ${Date.now()}`);
  for (const id of [foreign.project_id, "00000000-0000-0000-0000-000000000000", "not-a-uuid"]) {
    const res = await page.goto(`/projects/${id}?track=${foreign.id}`);
    expect(res?.status(), id).toBe(404);
    await expect(page.getByRole("heading", { name: "Project not found" })).toBeVisible();
    await expect(page).toHaveTitle("Mixdown"); // no title for a project that isn't the studio's (#686)
    await expect(page.getByText(foreign.id)).toHaveCount(0);
  }
});

test("every studio page names itself, and its project, in the browser tab (#686)", async ({ page }) => {
  const title = `Titled ${Date.now()}`;
  const track = await adminCreateTrack(DEV, title);
  await page.goto("/login");
  await expect(page).toHaveTitle("Sign in · Mixdown");
  await page.goto("/");
  await expect(page).toHaveTitle("Mix review and approval · Mixdown");

  await signIn(page, DEV);
  const project = `/projects/${track.project_id}`;
  for (const [path, tab] of [
    ["/projects", "Projects · Mixdown"],
    ["/projects/archived", "Archived projects · Mixdown"],
    [project, `${title} · Mixdown`],
    [`${project}?track=${track.id}`, `${title} · Mixdown`],
    [`${project}/delivery`, `Release files · ${title} · Mixdown`],
    [`${project}/record`, `Approval record · ${title} · Mixdown`],
  ]) {
    await page.goto(path);
    await expect(page, path).toHaveTitle(tab);
  }
});

test("signed-out visitors are sent to login and come back to the track", async ({ page }) => {
  await signIn(page, DEV);
  const url = new URL(await uploadTrack(page, `Return ${Date.now()}`));
  const path = url.pathname + url.search;
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/login");

  await page.goto(path);
  const loginUrl = `/login?next=${encodeURIComponent(path)}`;
  await expect(page).toHaveURL(loginUrl);

  // Signing in from there returns to the track, not the list.
  await page.goto(await requestMagicLink(page, DEV, loginUrl));
  await expect(page).toHaveURL(path);
  await expect(page.getByTestId("play-pause")).toBeVisible(); // the player (#105: its own transport)
});

test("an album: select a track in the sheet to hear it and see its comments; upload and delete from its row", async ({ page }) => {
  const stamp = Date.now();
  await signIn(page, DEV);
  const path = await newProject(page, `Album ${stamp}`);
  const a = `Alpha ${stamp}`, b = `Bravo ${stamp}`;
  const trackA = await addTrack(page, path, a, 3);
  const trackB = await addTrack(page, path, b, 5);

  // With no ?track, the first track is selected, and its comment stays with it.
  await page.goto(path);
  await expect(sheet(page).getByRole("row", { name: a, exact: true })).toHaveAttribute("aria-current", "true");
  await page.getByLabel("Comment", { exact: true }).fill("Note on Alpha");
  const name = page.getByLabel("Your name");
  if (await name.isVisible()) await name.fill("R.G.");
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.getByRole("region", { name: "Comments" })).toContainText("Note on Alpha");

  // Selecting B (its title in the sheet) loads B in the one player, with B's comments (none). Like Next (#629): A plays,
  // B opens and plays on, and the page stays where the sheet is (a short window, so the page scrolls).
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ width: viewport.width, height: 480 });
  await page.getByTestId("play-pause").click();
  await expect.poll(() => heardPlaying(page)).toBe(true);
  await sheet(page).getByRole("link", { name: b }).scrollIntoViewIfNeeded();
  const scrolled = await page.evaluate(() => window.scrollY);
  expect(scrolled).toBeGreaterThan(0);
  await sheet(page).getByRole("link", { name: b }).click();
  await expect(page).toHaveURL(`${path}?track=${trackB}`);
  await expect.poll(() => heardPlaying(page), { timeout: 10_000 }).toBe(true);
  expect(Math.abs((await page.evaluate(() => window.scrollY)) - scrolled)).toBeLessThan(50);
  await page.getByTestId("play-pause").click();
  await page.setViewportSize(viewport);
  await expect(sheet(page).getByRole("row", { name: b, exact: true })).toHaveAttribute("aria-current", "true");
  await expect(versionRegion(page)).toContainText(`${b}`);
  await expect.poll(() => heard(page).then((h) => h.d), { timeout: 15_000 }).toBeCloseTo(5, 0);
  await expect(page.getByText("Note on Alpha")).toHaveCount(0);
  await expect(audio(page)).toHaveCount(1); // one player on the page

  // Only the selected row shows Upload (#464): A's is in its ⋯ menu, which the helper falls back to.
  await expect(sheet(page).getByRole("button", { name: `Upload v2 of ${a}` })).toHaveCount(0);
  await expect(sheet(page).getByRole("button", { name: `Upload v2 of ${b}` })).toBeVisible();
  // Upload v2 of A from its row while B plays: the page then opens A on its new version.
  await uploadNextVersion(page, 2, { name: "alpha v2.wav", mimeType: "audio/wav", buffer: wav(2) }, a);
  await expect(page).toHaveURL(`${path}?track=${trackA}`, { timeout: 30_000 });
  await expect(versionRegion(page)).toContainText("alpha v2");
  await expect(sheet(page).getByRole("row", { name: a, exact: true })).toContainText("v2");
  await expect(sheet(page).getByRole("button", { name: `Upload v3 of ${a}` })).toBeVisible();

  // The line under the title starts with the current version, not the latest (#621): make v1 current again.
  await page.getByRole("button", { name: /^Mix version/ }).click();
  await page.getByRole("listbox", { name: "Mix version" }).getByRole("option", { name: /^v1\b/ }).click();
  await versionRegion(page).getByRole("button", { name: "Make v1 current" }).click();
  // Cells: Move handle, number, title (the version leads the line under it, #621).
  await expect(sheet(page).getByRole("row", { name: a, exact: true }).getByRole("cell").nth(2)).toContainText("v1 · ");

  // The ⋯ menu works from the keyboard: it opens on its first item, Escape closes it.
  const menuB = sheet(page).getByRole("button", { name: `Actions for ${b}` });
  await menuB.focus();
  await page.keyboard.press("Enter");
  // One item is highlighted at a time (#495): the focused one, from the keys.
  const highlighted = page.getByRole("menu").locator("[data-active]");
  await expect(page.getByRole("menuitem", { name: "Upload v2…" })).toBeFocused();
  await expect(highlighted).toHaveAccessibleName("Upload v2…");
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Rename…" })).toBeFocused(); // #464
  await page.keyboard.press("ArrowDown");
  // The last track moves up only (#699).
  await expect(page.getByRole("menuitem", { name: "Move up" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Delete track…" })).toBeFocused();
  await expect(highlighted).toHaveAccessibleName("Delete track…");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(menuB).toBeFocused();
  // An arrow pressed the moment the first item takes focus moves on (#656): the open highlights the item as the list
  // renders, not a frame later, so the keys never see the menu as opened with nothing picked.
  await page.evaluate(() => {
    const press = (e: FocusEvent) => queueMicrotask(() => e.target?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    document.addEventListener("focusin", press, { once: true });
  });
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Rename…" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menuB).toBeFocused();

  // Opened with a click, nothing is highlighted though the first item has focus; hovering highlights and focuses one
  // item only, and leaving the list clears it (#495).
  await menuB.click();
  await expect(page.getByRole("menuitem", { name: "Upload v2…" })).toBeFocused();
  await expect(highlighted).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Rename…" }).hover();
  await expect(highlighted).toHaveCount(1);
  await expect(highlighted).toHaveAccessibleName("Rename…");
  await expect(page.getByRole("menuitem", { name: "Rename…" })).toBeFocused();
  await page.getByRole("menuitem", { name: "Delete track…" }).hover();
  await expect(highlighted).toHaveCount(1);
  await expect(highlighted).toHaveAccessibleName("Delete track…");
  await page.mouse.move(0, 0);
  await expect(highlighted).toHaveCount(0);
  // Enter with nothing highlighted only highlights the focused item; it doesn't run it.
  await page.keyboard.press("Enter");
  await expect(highlighted).toHaveAccessibleName("Delete track…");
  await expect(page.getByRole("dialog", { name: `Delete ${b}?` })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Delete B from its menu: the page stays on the project, now a single.
  await menuB.click();
  await page.getByRole("menuitem", { name: "Delete track…" }).click();
  const dialog = page.getByRole("dialog", { name: `Delete ${b}?` });
  await dialog.getByLabel(/^Type .* to confirm$/).fill(b);
  await dialog.getByRole("button", { name: "Delete track" }).click();
  await expect(page).toHaveURL(path);
  await expect(page.getByText(`Deleted ${b}.`, { exact: true })).toBeVisible();
  await expect(sheet(page)).toHaveCount(0);
  await expect(versionRegion(page)).toContainText(`${a}`); // v1, current again
});

test("a track with no mix, picked while another plays, leaves nothing to start a later player (#629)", async ({ page }) => {
  const stamp = Date.now();
  await signIn(page, DEV);
  const path = await newProject(page, `Empty pick ${stamp}`);
  await addTrack(page, path, `Alpha ${stamp}`, 5);
  const empty = `Charlie ${stamp}`;
  await adminAddTrack(DEV, path.split("/").pop()!, empty);
  await page.goto(path);
  await page.getByTestId("play-pause").click();
  await expect.poll(() => audio(page).evaluate((el: HTMLAudioElement) => !el.paused)).toBe(true);
  // No player opens for it, so nothing plays under it (#432: the page's deck pauses), nor starts unasked later.
  await sheet(page).getByRole("link", { name: empty }).click();
  await expect(page.getByText("No mix uploaded yet")).toBeVisible();
  // Upload mix once (#534, S9): the player slot's; its selected sheet row keeps only ⋯.
  await expect(page.getByRole("button", { name: `Upload mix of ${empty}` })).toHaveCount(1);
  await expect(versionRegion(page).getByRole("button", { name: `Upload mix of ${empty}` })).toBeVisible();
  await expect.poll(() => audio(page).evaluate((el: HTMLAudioElement) => el.paused)).toBe(true);
});

test("a row's upload keeps its progress, error and Try again while the engineer switches tracks", async ({ page }) => {
  const stamp = Date.now();
  await signIn(page, DEV);
  const path = await newProject(page, `Switch ${stamp}`);
  const a = `Alpha ${stamp}`, b = `Bravo ${stamp}`;
  await addTrack(page, path, a, 2);
  const trackB = await addTrack(page, path, b, 2);
  await page.goto(path); // A selected

  // Storage stalls, then drops the connection: long enough to switch tracks mid-upload.
  let release!: () => void;
  const stalled = new Promise<void>((r) => (release = r));
  await page.route("http://127.0.0.1:55340/**", async (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    await stalled;
    await route.abort();
  });
  const rowB = sheet(page).getByRole("row", { name: b, exact: true });
  await uploadNextVersion(page, 2, { name: "bravo v2.wav", mimeType: "audio/wav", buffer: wav(2) }, b);
  await expect(rowB).toContainText("Uploading…", { timeout: 15_000 });

  // Selecting B remounts the player and the sheet inside it: the upload carries on, its progress still shows.
  await rowB.getByRole("link", { name: b }).click();
  await expect(page).toHaveURL(`${path}?track=${trackB}`);
  await expect(rowB).toHaveAttribute("aria-current", "true");
  await expect(rowB).toContainText("Uploading…");

  release();
  // Both automatic retries (#21) drop too, after their 1 s and 3 s waits.
  await expect(rowB).toContainText("The upload failed. Check your connection.", { timeout: 15_000 });
  await page.unroute("http://127.0.0.1:55340/**");
  await rowB.getByRole("button", { name: "Try again" }).click();
  await expect(versionRegion(page)).toContainText("bravo v2", { timeout: 30_000 });
  await expect(rowB.getByRole("button", { name: `Upload v3 of ${b}` })).toBeVisible();
});

test("a row's upload that finishes while Add tracks is open leaves the dialog as it is (#534)", async ({ page }) => {
  const stamp = Date.now();
  await signIn(page, DEV);
  const path = await newProject(page, `Away ${stamp}`);
  const a = `Alpha ${stamp}`, b = `Bravo ${stamp}`;
  await addTrack(page, path, a, 2);
  await addTrack(page, path, b, 2);
  await page.goto(path);

  let release!: () => void;
  const stalled = new Promise<void>((r) => (release = r));
  await page.route("http://127.0.0.1:55340/**", async (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    await stalled;
    await route.continue();
  });
  await uploadNextVersion(page, 2, { name: "bravo v2.wav", mimeType: "audio/wav", buffer: wav(2) }, b);
  await expect(sheet(page).getByRole("row", { name: b, exact: true })).toContainText("Uploading…", { timeout: 15_000 });

  // The upload's save refreshes the page under the dialog, which keeps its files and the title typed.
  const dialog = await openAddTracks(page, { name: "charlie.wav", mimeType: "audio/wav", buffer: wav(1) });
  await dialog.getByLabel(/^Title of track /).fill(`Charlie ${stamp}`);
  const saved = page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes(path), { timeout: 30_000 });
  release();
  await saved;
  await expect(sheet(page).getByRole("row", { name: b, exact: true })).toContainText("v2", { timeout: 15_000 });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel(/^Title of track /)).toHaveValue(`Charlie ${stamp}`);
  await page.unroute("http://127.0.0.1:55340/**");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("a new track's first upload shows in its player slot, never 'No mix uploaded yet' (#534, S1)", async ({ page }) => {
  const stamp = Date.now();
  await signIn(page, DEV);
  const path = await newProject(page, `First upload ${stamp}`);
  await addTrack(page, path, `Alpha ${stamp}`, 2);

  let release!: () => void;
  const stalled = new Promise<void>((r) => (release = r));
  await page.route("http://127.0.0.1:55340/**", async (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    await stalled;
    await route.continue();
  });
  const bravo = `Bravo ${stamp}`;
  await startTrack(page, bravo, { name: "bravo first.wav", mimeType: "audio/wav", buffer: wav(2) });
  const slot = versionRegion(page);
  await expect(slot).toContainText("Uploading the first mix", { timeout: 15_000 });
  await expect(slot).toContainText("bravo first.wav");
  await expect(slot.getByRole("button", { name: `Cancel: ${bravo}` })).toBeVisible();
  await expect(page.getByText("No mix uploaded yet")).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Upload mix of ${bravo}` })).toHaveCount(0);

  release();
  await expect(slot.getByTestId("playback-tag")).toBeVisible({ timeout: 30_000 });
  await page.unroute("http://127.0.0.1:55340/**");
});

test("a finished first upload leads straight from 'Finishing…' to the player, never to 'No mix' (#950)", async ({ page }) => {
  test.slow(); // two uploads, each held at the PUT and at the page's refresh
  const stamp = Date.now();
  await signIn(page, DEV);

  // Every upload waits until it's let go; from then on the project page's refresh takes a second longer.
  let letGo!: () => void;
  let held!: Promise<void>;
  let slow = false;
  const hold = () => {
    slow = false;
    held = new Promise((r) => (letGo = r));
  };
  await page.route("http://127.0.0.1:55340/**", async (route) => {
    if (route.request().method() === "PUT") await held;
    await route.continue();
  });
  await page.route(/\/projects\/[0-9a-f-]{36}\?/, async (route) => {
    if (slow && route.request().method() === "GET") await new Promise((r) => setTimeout(r, 1_000));
    await route.continue();
  });

  /** Lets the upload go and names what each frame showed, from uploading to the player. */
  async function shownUntilPlayer() {
    await expect(versionRegion(page)).toContainText("Uploading the first mix", { timeout: 15_000 });
    const shown = page.evaluate(
      () =>
        new Promise<string[]>((resolve) => {
          const seen: string[] = [];
          const tick = () => {
            const text = document.querySelector("main")!.textContent!;
            const player = document.querySelector("[data-testid=playback-tag]") !== null;
            const now = /No mix (uploaded )?yet/.test(text) ? "no mix" : player ? "player" : text.includes("Finishing…") ? "finishing" : "uploading";
            if (seen.at(-1) !== now) seen.push(now);
            if (player) resolve(seen);
            else requestAnimationFrame(tick);
          };
          tick();
        }),
    );
    slow = true;
    letGo();
    return shown;
  }

  hold();
  const dialog = await openNewProject(page);
  await dialog.getByTestId("add-files-input").setInputFiles({ name: "first.wav", mimeType: "audio/wav", buffer: wav(1) });
  await dialog.getByLabel("Title", { exact: true }).fill(`Straight ${stamp}`);
  await dialog.getByRole("button", { name: "Create project" }).click();
  await expect(page).toHaveURL(TRACK_URL);
  expect(await shownUntilPlayer()).toEqual(["uploading", "finishing", "player"]);

  // Add tracks: the new track's row in the sheet too.
  hold();
  await startTrack(page, `Second ${stamp}`, { name: "second.wav", mimeType: "audio/wav", buffer: wav(1) });
  expect(await shownUntilPlayer()).toEqual(["uploading", "finishing", "player"]);
});

test("an empty project is its drop zone: one action, one sentence, no Share yet (#534, S10)", async ({ page }) => {
  const stamp = Date.now();
  await signIn(page, DEV);
  await newProject(page, `Empty ${stamp}`);
  const empty = page.getByRole("region", { name: "No tracks yet" });
  await expect(empty).toContainText("Each file becomes a track and starts uploading.");
  await expect(empty.locator("button")).toHaveCount(1); // the file input is only its picker
  await expect(empty.getByRole("button", { name: "Choose files" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Share/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add track", exact: true })).toHaveCount(0);

  // Choose files opens Add tracks with them, numbered from 01; adding opens the first new track.
  const dialog = await openAddTracks(page, [
    { name: "b side.wav", mimeType: "audio/wav", buffer: wav(1) },
    { name: "a side.wav", mimeType: "audio/wav", buffer: wav(1) },
  ]);
  await expect(dialog.getByLabel("Title of track 01")).toHaveValue("a side");
  await expect(dialog.getByLabel("Title of track 02")).toHaveValue("b side");
  await dialog.getByRole("button", { name: "Add 2 tracks" }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 30_000 });
  await expect(sheet(page).getByRole("row", { name: / side$/ })).toHaveCount(2, { timeout: 30_000 });
  await expect(page.getByRole("button", { name: /^Share/ })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Add track", exact: true })).toBeVisible();
});

test("a track link keeps ?v and ?t: that version, from that time", async ({ page }) => {
  await signIn(page, DEV);
  const url = await uploadTrack(page, `Track link ${Date.now()}`);
  const trackId = trackIdOf(url);
  await page.goto(`${projectPathOf(url)}?track=${trackId}&v=1&t=3`);
  await expect.poll(() => audio(page).evaluate((a: HTMLAudioElement) => a.currentTime), { timeout: 15_000 }).toBe(3);
});
