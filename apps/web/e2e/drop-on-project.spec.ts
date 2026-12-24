import { expect, test, type Locator, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { wav } from "./share";
import { newProject, openNewProject, TRACK_URL, trackIdOf } from "./projects";
import { DEV, DEV2 } from "./users";
import { captureAction, expectOriginRefused, replayAction } from "./tamper";
import { LEAVE_UPLOADS_MESSAGE } from "../src/lib/drop-rules";
import { bytes, id3Frames, riffChunk, textBody, wav as taggedWavOf, wavFmt } from "../unit/tag-builders";

// Drop files on a project page (#329, mockup A): on the page they become new tracks at the end, uploaded one at a time
// with progress in their rows; on a track row, one file is its next version and several are refused; on a project row
// of the Projects page, they're added to that project. Add track takes several files too (329-phone). The labels' edge
// cases are in unit/drop-rules.spec.ts. The server checks membership as for any upload (server-checks.spec.ts).
// Each test here sets up its own tracks, so none depends on another: Playwright spreads them over the workers
// instead of running the whole file on one, which would leave that worker finishing alone (#446).
test.describe.configure({ mode: "parallel" });

type Drop = { name: string; type: string; base64: string };
const audio = (name: string, buffer = wav(1)): Drop => ({ name, type: "audio/wav", base64: buffer.toString("base64") });
const text = (name: string): Drop => ({ name, type: "text/plain", base64: Buffer.from("not audio").toString("base64") });
/** A one-second WAV with an ID3 title tag. */
const titled = (title: string) =>
  taggedWavOf(wavFmt(), riffChunk("data", Buffer.alloc(44100 * 4)), riffChunk("id3 ", bytes(id3Frames(4, { id: "TIT2", body: textBody(3, title) }))));

/** Drags files from "the desktop" over `target` (dragenter, dragover); returns the DataTransfer to drop there. */
async function dragFiles(page: Page, target: Locator, files: Drop[]) {
  const dataTransfer = await page.evaluateHandle((files) => {
    const dt = new DataTransfer();
    for (const f of files) {
      const bytes = Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0));
      dt.items.add(new File([bytes], f.name, { type: f.type }));
    }
    return dt;
  }, files);
  await target.dispatchEvent("dragenter", { dataTransfer, clientX: 400, clientY: 300 });
  await target.dispatchEvent("dragover", { dataTransfer, clientX: 400, clientY: 300 });
  return dataTransfer;
}

const sheet = (page: Page) => page.getByRole("table", { name: "Tracks" });
const trackRows = (page: Page) => sheet(page).locator("tr[data-track-row]");
const rowTitles = (page: Page) => trackRows(page).evaluateAll((rows) => rows.map((r) => r.getAttribute("aria-label")));
const badge = (page: Page) => page.getByTestId("drop-badge");

/** A project made from files on New project (one track per file, uploaded); returns its path. */
async function projectWith(page: Page, title: string, names: string[]) {
  const dialog = await openNewProject(page);
  await dialog.getByTestId("add-files-input").setInputFiles(names.map((name) => ({ name, mimeType: "audio/wav", buffer: wav(1) })));
  // A single's title fills from its file name once the file is read. `fill` selects the field, then types: a name that
  // lands between the two moves the caret to its end, and the typed title goes after it ("UndertowUndertow …", #790,
  // #793). So the files are in first.
  if (names.length === 1) await expect(dialog.getByLabel("Title", { exact: true })).not.toHaveValue("");
  else await expect(dialog.getByRole("list", { name: "Tracks" }).getByRole("listitem")).toHaveCount(names.length);
  await dialog.getByLabel("Title", { exact: true }).fill(title);
  await dialog.getByRole("button", { name: names.length > 1 ? `Create project and upload ${names.length} tracks` : "Create project" }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 30_000 });
  // The files upload in the project's rows (#351): wait until every track has its mix.
  await expect(page.getByTestId("track-upload-status")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByRole("button", { name: /^Upload mix of / })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Mix" })).not.toContainText("No mix uploaded yet", { timeout: 30_000 });
  return new URL(page.url()).pathname;
}

test("files dropped on the page become new tracks at the end, titled from their tags, uploaded in order", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, DEV);
  await projectWith(page, `Night drive ${Date.now()}`, ["01 Headlights.wav", "02 Overpass.wav"]);
  const opened = page.url();
  await expect(trackRows(page)).toHaveCount(2);

  const dt = await dragFiles(page, page.locator("main h1"), [audio("zz_take.wav", titled("Paper moon")), audio("06 Outro.wav"), text("notes.txt")]);
  await expect(page.getByTestId("new-tracks-slot")).toContainText("Drop to add 3 new tracks at the end");
  await expect(badge(page)).toHaveText("3 new tracks");
  await page.locator("main h1").dispatchEvent("drop", { dataTransfer: dt });

  // The new rows come at once, at the end, in file-name order: a title tag wins over the file name.
  await expect(trackRows(page)).toHaveCount(4);
  expect(await rowTitles(page)).toEqual(["Headlights", "Overpass", "Outro", "Paper moon"]);
  await expect(page.getByText("Left out notes.txt: not an audio file we can play.")).toBeVisible();
  // Each uploads in turn; the page stays where it was.
  await expect(page.getByRole("button", { name: /^Upload mix of / })).toHaveCount(0, { timeout: 30_000 });
  await expect(trackRows(page).filter({ hasText: "Paper moon" })).toContainText("v1");
  await expect(trackRows(page).filter({ hasText: "Outro" })).toContainText("v1");
  expect(page.url()).toBe(opened);
});

test("one file dropped on a track row is its next version; several are refused and upload nothing", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, DEV);
  await projectWith(page, `Gold leaf ${Date.now()}`, ["01 Headlights.wav", "02 Overpass.wav"]);
  const overpass = trackRows(page).filter({ hasText: "Overpass" });

  // Several files over a row: refused before the drop (the browser gives the count), and on the drop.
  const two = await dragFiles(page, overpass, [audio("a.wav"), audio("b.wav")]);
  await expect(overpass.getByTestId("row-drop-label")).toHaveText("One file per version");
  await expect(badge(page)).toHaveText("One file per version");
  await overpass.dispatchEvent("drop", { dataTransfer: two });
  await expect(
    page.getByText("One file per version. Drop a single file on Overpass, or drop these 2 at the top of the page to add them as new tracks."),
  ).toBeVisible();
  await expect(trackRows(page)).toHaveCount(2);

  // One file: Overpass v2, the same upload as its Upload v2 button.
  const one = await dragFiles(page, overpass, [audio("Overpass mix 4.wav", wav(2))]);
  await expect(page.getByText(/^One file per version\./)).toHaveCount(0); // a new drag clears the message
  await expect(overpass.getByTestId("row-drop-label")).toHaveText("Drop for v2");
  await expect(badge(page)).toHaveText("v2 of Overpass");
  await overpass.dispatchEvent("drop", { dataTransfer: one });
  await expect(page).toHaveURL(TRACK_URL);
  await expect(overpass).toContainText("v2", { timeout: 30_000 });
  await expect(overpass).toContainText("2 versions");
  await expect(trackRows(page)).toHaveCount(2);
});

const player = (page: Page) => page.getByRole("region", { name: "Mix", exact: true });
const playerEdge = (page: Page) => page.getByTestId("player-drop-edge");

test("one file dropped on a single's player is its next version; several are refused; the comments still make tracks (#769)", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, DEV);
  const title = `Slack water ${Date.now()}`;
  await projectWith(page, title, ["Slack water.wav"]); // a single: no track sheet, so no row to drop on
  await expect(sheet(page)).toHaveCount(0);

  const two = await dragFiles(page, player(page), [audio("a.wav"), audio("b.wav")]);
  await expect(playerEdge(page)).toHaveClass(/border-danger/);
  await expect(badge(page)).toHaveText("One file per version");
  await player(page).dispatchEvent("drop", { dataTransfer: two });
  await expect(page.getByText(`One file per version. Drop a single file on ${title}, or drop these 2 at the top of the page to add them as new tracks.`)).toBeVisible();
  await expect(sheet(page)).toHaveCount(0);

  const one = await dragFiles(page, player(page), [audio("Slack water 2.wav", wav(2))]);
  await expect(playerEdge(page)).toHaveClass(/border-primary/);
  await expect(badge(page)).toHaveText(`v2 of ${title}`);
  await player(page).dispatchEvent("drop", { dataTransfer: one });
  await expect(player(page).getByRole("button", { name: /^Mix version/ })).toContainText("v2", { timeout: 30_000 });
  await expect(sheet(page)).toHaveCount(0);

  // The comments panel beside the player is still the page: a new track.
  const comments = page.getByRole("region", { name: /^Comments/ });
  const three = await dragFiles(page, comments, [audio("Coda.wav")]);
  await expect(playerEdge(page)).toHaveCount(0);
  await expect(badge(page)).toHaveText("1 new track");
  await comments.dispatchEvent("drop", { dataTransfer: three });
  await expect(trackRows(page)).toHaveCount(2);
  await expect(page.getByRole("button", { name: /^Upload mix of / })).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByTestId("track-upload-status")).toHaveCount(0, { timeout: 30_000 });

  // On an album, the player's version is the open track's, and only the player lights up, not its row.
  const four = await dragFiles(page, player(page), [audio("Slack water 3.wav", wav(3))]);
  await expect(badge(page)).toHaveText(`v3 of ${title}`);
  await expect(page.getByTestId("row-drop-label")).toHaveCount(0);
  await player(page).dispatchEvent("drop", { dataTransfer: four });
  await expect(trackRows(page).filter({ hasText: title })).toContainText("v3", { timeout: 30_000 });
  await expect(trackRows(page)).toHaveCount(2);
});

test("Upload v2 opens the add-files dialog with one file: picked or dropped, replaced, then uploaded (#769)", { tag: "@webkit" }, async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, DEV);
  const title = `Neap tide ${Date.now()}`;
  await projectWith(page, title, ["Neap tide.wav"]);
  const open = page.getByRole("button", { name: `Upload v2 of ${title}` });
  const dialog = page.getByRole("dialog", { name: `Upload v2 of ${title}` });
  await open.click();
  const upload = dialog.getByRole("button", { name: "Upload v2" });
  await expect(dialog.getByRole("button", { name: "Choose file" })).toBeFocused(); // never the hidden file input (#889)
  await expect(upload).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();

  await open.click();
  const two = await dragFiles(page, dialog, [audio("a.wav"), audio("b.wav")]);
  await expect(badge(page)).toHaveText("One file per version");
  await dialog.dispatchEvent("drop", { dataTransfer: two });
  await expect(dialog.getByText("One file per version. Drop a single file.")).toBeVisible();
  await expect(upload).toBeDisabled();
  await dialog.getByTestId("add-files-input").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("no") });
  await expect(dialog.getByText("Left out notes.txt: not an audio file we can play.")).toBeVisible();

  // A dropped file shows its name and tags; picking another replaces it.
  const one = await dragFiles(page, dialog, [audio("take 1.wav", titled("Paper moon"))]);
  await expect(badge(page)).toHaveText(`v2 of ${title}`);
  await dialog.dispatchEvent("drop", { dataTransfer: one });
  await expect(dialog.getByText("take 1.wav", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Paper moon")).toBeVisible();
  await dialog.getByTestId("add-files-input").setInputFiles({ name: "take 2.wav", mimeType: "audio/wav", buffer: wav(2) });
  await expect(dialog.getByText("take 2.wav", { exact: true })).toBeVisible();
  await expect(dialog.getByText("take 1.wav", { exact: true })).toHaveCount(0);
  await upload.click();
  await expect(dialog).toBeHidden();
  await expect(player(page).getByRole("button", { name: /^Mix version/ })).toContainText("v2", { timeout: 30_000 });
});

test("files dropped on a project row on the Projects page are added to it as new tracks", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, DEV);
  const title = `Harbour lights ${Date.now()}`;
  const path = await newProject(page, title);
  await page.goto("/projects");
  await expect(page.getByText("Drop mixes here to start a project, or on a project to add tracks.")).toBeVisible();

  const row = page.getByRole("row", { name: title });
  const dt = await dragFiles(page, row, [audio("02 Undertow.wav"), audio("01 Tide.wav")]);
  await expect(row.getByTestId("row-drop-label")).toHaveText("Add 2 tracks");
  await expect(badge(page)).toHaveText(`2 new tracks in ${title}`);
  await expect(page.getByTestId("new-project-slot")).toHaveText("New project goes here");
  await row.dispatchEvent("drop", { dataTransfer: dt });

  await expect(page).toHaveURL(path);
  await expect(trackRows(page)).toHaveCount(2);
  expect(await rowTitles(page)).toEqual(["Tide", "Undertow"]);
  await expect(page.getByRole("button", { name: /^Upload mix of / })).toHaveCount(0, { timeout: 30_000 });
});

test("Add tracks takes several files: the list numbered after the last track, then they upload on the project page", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, DEV);
  const single = `Undertow ${Date.now()}`;
  await projectWith(page, single, ["Undertow.wav"]); // a single: its track takes the project's title
  await page.getByRole("button", { name: "Add track", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add tracks" });
  // A file dropped while the dialog is open goes in its list, not on the page behind it (#534).
  const dropped = await dragFiles(page, dialog, [audio("01 Intro.wav")]);
  await expect(badge(page)).toHaveText("Add 1 file");
  await dialog.dispatchEvent("drop", { dataTransfer: dropped });
  const files = dialog.getByRole("list", { name: "Tracks" }).getByRole("listitem");
  await expect(files).toHaveCount(1);
  await dialog.getByRole("button", { name: "Remove 01 Intro.wav" }).click(); // back to the drop zone
  await expect(dialog.getByRole("button", { name: "Add tracks" })).toBeDisabled();

  await dialog.getByTestId("add-files-input").setInputFiles(
    ["03 Coda.wav", "02 Paper moon.wav"].map((name) => ({ name, mimeType: "audio/wav", buffer: wav(1) })),
  );
  await expect(dialog.getByText("2 files, added after track 01")).toBeVisible();
  await expect(files).toHaveCount(2);
  expect(await files.evaluateAll((rows) => rows.map((r) => r.getAttribute("aria-label")))).toEqual(["02 Paper moon.wav", "03 Coda.wav"]);
  await expect(dialog.getByRole("button", { name: "Move Paper moon" })).toBeVisible();
  await expect(files.first()).toContainText("02"); // numbered after the project's one track
  await files.last().getByRole("textbox").fill("Coda (live)");
  const more = await dragFiles(page, dialog, [audio("04 Outro.wav")]);
  await dialog.dispatchEvent("drop", { dataTransfer: more });
  await expect(files).toHaveCount(3);
  await files.last().getByRole("button", { name: "Remove 04 Outro.wav" }).click();
  await dialog.getByRole("button", { name: "Add 2 tracks" }).click();

  // The dialog closes, and the page opens the first new track while they upload.
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 30_000 });
  await expect(trackRows(page)).toHaveCount(3);
  expect(await rowTitles(page)).toEqual([single, "Paper moon", "Coda (live)"]);
  await expect(page.getByRole("heading", { name: "Paper moon" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Upload mix of / })).toHaveCount(0, { timeout: 30_000 });
});

test("Add tracks doesn't open its first track if the engineer opened another while they were being made (#534 review)", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, DEV);
  await projectWith(page, `Riptide ${Date.now()}`, ["01 Headlights.wav", "02 Overpass.wav"]);
  await page.getByRole("button", { name: "Add track", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add tracks" });
  await dialog.getByTestId("add-files-input").setInputFiles(
    ["03 A.wav", "04 B.wav"].map((name) => ({ name, mimeType: "audio/wav", buffer: wav(1) })),
  );
  await slowActions(page, 1500); // making each track takes a while
  await dialog.getByRole("button", { name: "Add 2 tracks" }).click();
  await expect(dialog).toBeHidden();
  const overpass = trackRows(page).filter({ hasText: "Overpass" });
  await overpass.getByRole("link", { name: "Overpass" }).click();
  const id = await overpassId(page);
  await expect(page).toHaveURL(new RegExp(`track=${id}`));
  await expect(trackRows(page)).toHaveCount(4, { timeout: 30_000 });
  await expect(page.getByTestId("pending-uploads")).toHaveCount(0, { timeout: 60_000 }); // made and uploaded
  await expect(page).toHaveURL(new RegExp(`track=${id}`));
  await expect(page.getByRole("heading", { name: "02 Overpass", level: 2 })).toBeVisible();
});

// Cancelling uploads of dropped tracks (#344, mockup A). Storage holds every upload, so nothing finishes on its own.
const storagePut = /127\.0\.0\.1:55340\//;
const holdUploads = (page: Page) => page.route(storagePut, (route) => (route.request().method() === "PUT" ? undefined : route.continue()));
/** Resolves once an upload's PUT reaches storage (and is held): its createUploadUrl call is over. */
const uploadHeld = (page: Page) => page.waitForRequest((r) => r.method() === "PUT" && storagePut.test(r.url()));

test("Cancel on a row and Cancel all stop dropped files and delete their new tracks on the server", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, DEV);
  await projectWith(page, `Undertow ${Date.now()}`, ["01 Headlights.wav", "02 Overpass.wav"]);
  await holdUploads(page);

  const dt = await dragFiles(page, page.locator("main h1"), [audio("03 Static bloom.wav"), audio("04 Paper moon.wav"), audio("05 Outro.wav")]);
  await page.locator("main h1").dispatchEvent("drop", { dataTransfer: dt });
  const pending = page.getByTestId("pending-uploads");
  await expect(pending).toContainText("Adding 3 tracks · 3 uploading", { timeout: 15_000 }); // up to 3 at once (#338)
  await expect(trackRows(page)).toHaveCount(5);

  // A row's Cancel takes its track away; the others carry on.
  await page.getByRole("button", { name: "Cancel: Outro" }).click();
  await expect(trackRows(page)).toHaveCount(4);
  await expect(pending).toContainText("Adding 2 tracks · 2 uploading");

  // Cancel all: the rest, with their tracks; the tracks that were there stay.
  await pending.getByRole("button", { name: "Cancel all" }).click();
  await expect(page.getByText("Cancelled 2 uploads and removed their tracks.")).toBeVisible();
  await expect(pending).toHaveCount(0);
  await expect(trackRows(page)).toHaveCount(2);
  await page.reload();
  expect(await rowTitles(page)).toEqual(["Headlights", "Overpass"]);
});

test("Cancel all removes its tracks in one request, which deletes only what the caller may (#351)", async ({ page, browser }) => {
  test.setTimeout(90_000);
  await signIn(page, DEV);
  const path = await projectWith(page, `Riptide ${Date.now()}`, ["01 Headlights.wav", "02 Overpass.wav"]);
  const headlights = trackIdOf(page.url()); // track 01, with its mix
  await holdUploads(page);
  const held = uploadHeld(page);
  const dt = await dragFiles(page, page.locator("main h1"), [audio("03 Undertow.wav")]);
  await page.locator("main h1").dispatchEvent("drop", { dataTransfer: dt });
  const pending = page.getByTestId("pending-uploads");
  await expect(pending).toContainText("Adding 1 track", { timeout: 15_000 });
  // Only once the upload is past its own Server Action (createUploadUrl): "Adding 1 track" shows while it's still
  // preparing, and capturing then took that call instead, failing the upload and removing Cancel all (#498).
  await held;
  // Cancel all's one deleteTracks call, captured (never sent), to replay. The upload's own cancelUpload (#573) goes through.
  const call = await captureAction(page, () => pending.getByRole("button", { name: "Cancel all" }).click(), { body: /trackIds/ });
  const invalid = { ok: false, error: "Invalid request." };

  // Another workspace's engineer deletes nothing.
  const ctx = await browser.newContext();
  const other = await ctx.newPage();
  await signIn(other, DEV2);
  expect(await replayAction(other.request, call, [{ trackIds: [headlights] }])).toEqual({ ok: true, removed: [] });
  await ctx.close();
  // From another site: refused. A list with a bad id: refused whole.
  await expectOriginRefused(page.request, call, [{ trackIds: [headlights] }]);
  expect(await replayAction(page.request, call, [{ trackIds: [headlights, "nope"] }])).toEqual(invalid);
  expect(await replayAction(page.request, call, [{ trackIds: [] }])).toEqual(invalid);
  expect(await replayAction(page.request, call, [{ trackId: headlights }])).toEqual(invalid);
  await page.goto(path);
  expect(await rowTitles(page)).toEqual(["Headlights", "Overpass", "Undertow"]);

  // The owner's own call, from our origin, deletes.
  expect(await replayAction(page.request, call, [{ trackIds: [headlights] }])).toEqual({ ok: true, removed: [headlights] });
  await page.reload();
  expect(await rowTitles(page)).toEqual(["Overpass", "Undertow"]);
});

test("a link within /projects keeps the uploads going; one out of it asks first (#355, #365)", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, DEV);
  const title = `Low tide ${Date.now()}`;
  await projectWith(page, title, ["01 Headlights.wav", "02 Overpass.wav"]);
  await holdUploads(page);
  const dt = await dragFiles(page, page.locator("main h1"), [audio("03 Static bloom.wav")]);
  await page.locator("main h1").dispatchEvent("drop", { dataTransfer: dt });
  await expect(page.getByTestId("pending-uploads")).toContainText("1 uploading", { timeout: 15_000 });

  const asked: string[] = [];
  // Another track, and the Projects page, keep the uploads: no confirm.
  page.on("dialog", (d) => void (asked.push(d.message()), d.dismiss())); // dismissed, so a wrong ask fails below
  await trackRows(page).filter({ hasText: "Overpass" }).getByRole("link", { name: "Overpass" }).click();
  await expect(page).toHaveURL(/track=/);
  await page.locator("main").getByRole("link", { name: "Projects" }).click();
  await expect(page).toHaveURL(/\/projects$/);
  expect(asked).toEqual([]);
  page.removeAllListeners("dialog");
  // The project's row shows its upload in place of its status (365-a-projects); the header doesn't, on a desktop.
  await expect(page.getByRole("row", { name: title }).getByTestId("row-uploads")).toContainText("Uploading 1 of 1 track");
  await expect(page.getByTestId("uploads-indicator")).toBeHidden();

  // Profile leaves /projects: the browser's confirm. Staying keeps the page and its upload.
  const profile = page.getByRole("navigation", { name: "Account" }).getByRole("link", { name: "Profile" });
  page.once("dialog", (d) => void (asked.push(d.message()), d.dismiss()));
  await profile.click();
  await expect.poll(() => asked.length).toBe(1);
  expect(asked[0]).toBe(LEAVE_UPLOADS_MESSAGE);
  await expect(page).toHaveURL(/\/projects$/);
  await expect(page.getByRole("row", { name: title }).getByTestId("row-uploads")).toBeVisible();

  // Leaving anyway goes.
  page.once("dialog", (d) => void d.accept());
  await profile.click();
  await expect(page).toHaveURL(/\/profile$/);
});

test("Cancel upload stops a new version and keeps the track; a failed new track can be removed", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, DEV);
  await projectWith(page, `Riptide ${Date.now()}`, ["01 Headlights.wav", "02 Overpass.wav"]);
  await holdUploads(page);
  const overpass = trackRows(page).filter({ hasText: "Overpass" });

  // A new version dropped on a row: Cancel upload, and the track stays on v1. (Overpass isn't the selected row, so it
  // shows no Upload button, #464.)
  const one = await dragFiles(page, overpass, [audio("Overpass v2.wav")]);
  await overpass.dispatchEvent("drop", { dataTransfer: one });
  await page.getByRole("button", { name: "Cancel upload: Overpass" }).click();
  await expect(page.getByRole("button", { name: "Cancel upload: Overpass" })).toHaveCount(0);
  await overpass.getByRole("button", { name: "Actions for Overpass" }).click();
  await expect(page.getByRole("menuitem", { name: "Upload v2…" })).toBeEnabled(); // back to idle
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("track-upload-status")).toHaveCount(0);
  await page.reload();
  await expect(trackRows(page)).toHaveCount(2);
  await expect(overpass).toContainText("v1");

  // A dropped file whose upload fails: Try again, or Remove track.
  await page.unroute(/127\.0\.0\.1:55340\//);
  await page.route(/127\.0\.0\.1:55340\//, (route) => (route.request().method() === "PUT" ? route.abort() : route.continue()));
  // Dragged until the reloaded page has hydrated and shows the drop badge.
  let dt: Awaited<ReturnType<typeof dragFiles>> | undefined;
  await expect(async () => {
    dt = await dragFiles(page, page.locator("main h1"), [audio("Static bloom.wav")]);
    await expect(badge(page)).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await page.locator("main h1").dispatchEvent("drop", { dataTransfer: dt });
  await expect(page.getByText("The upload failed. Check your connection.")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await page.getByRole("button", { name: "Remove track: Static bloom" }).click();
  await expect(trackRows(page)).toHaveCount(2);
  await page.reload();
  await expect(trackRows(page)).toHaveCount(2);
});

test("up to 3 dropped files upload at once, the rest wait and can be cancelled, and each track gets one version", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, DEV);
  await projectWith(page, `Slipstream ${Date.now()}`, ["01 Headlights.wav", "02 Overpass.wav"]);
  // Storage holds every upload until released, so the cap shows.
  const held: { continue: () => Promise<void> }[] = [];
  let release = false;
  let puts = 0;
  await page.route(/127\.0\.0\.1:55340\//, (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    puts++;
    return release ? route.continue() : void held.push(route);
  });

  const names = ["03 Static bloom.wav", "04 Paper moon.wav", "05 Outro.wav", "06 Coda.wav", "07 Fade.wav"];
  const dt = await dragFiles(page, page.locator("main h1"), names.map((n) => audio(n)));
  await page.locator("main h1").dispatchEvent("drop", { dataTransfer: dt });
  const pending = page.getByTestId("pending-uploads");
  await expect(pending).toContainText("Adding 5 tracks · 3 uploading, 2 waiting", { timeout: 15_000 });
  await expect.poll(() => held.length, { timeout: 15_000 }).toBe(3);
  await expect(trackRows(page).filter({ hasText: "Coda" }).getByText("Waiting")).toBeVisible();

  // A waiting file's Cancel (#344) takes it out of the queue: its track goes and its upload never starts.
  await page.getByRole("button", { name: "Cancel: Fade" }).click();
  await expect(trackRows(page)).toHaveCount(6);
  await expect(pending).toContainText("Adding 4 tracks · 3 uploading, 1 waiting");

  // One finishes: Coda starts, still 3 at once.
  await held.shift()!.continue();
  await expect.poll(() => held.length, { timeout: 15_000 }).toBe(3);
  await expect(pending).toContainText("Adding 3 tracks · 3 uploading");
  release = true;
  for (const r of held.splice(0)) await r.continue();
  await expect(pending).toHaveCount(0, { timeout: 30_000 });
  expect(puts).toBe(4); // Fade's upload never started
  await page.reload();
  await expect(trackRows(page)).toHaveCount(6);
  for (const t of ["Static bloom", "Paper moon", "Outro", "Coda"]) await expect(trackRows(page).filter({ hasText: t })).toContainText("v1");
  await expect(page.getByRole("button", { name: /^Upload v3 of / })).toHaveCount(0); // the selected track has no v2 (the rows' "v1" checks cover the rest)
});

test("a dropped track saved by Try again is no longer new: a later Cancel all leaves it", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, DEV);
  await projectWith(page, `Backwash ${Date.now()}`, ["01 Headlights.wav", "02 Overpass.wav"]);
  // The first upload to storage fails (with both automatic retries, #21), then storage holds uploads once `hold` is set.
  let puts = 0;
  let hold = false;
  await page.route(/127\.0\.0\.1:55340\//, (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    if (++puts <= 3) return route.abort();
    return hold ? undefined : route.continue();
  });
  const first = await dragFiles(page, page.locator("main h1"), [audio("Static bloom.wav")]);
  await page.locator("main h1").dispatchEvent("drop", { dataTransfer: first });
  const bloom = trackRows(page).filter({ hasText: "Static bloom" });
  await bloom.getByRole("button", { name: "Try again" }).click({ timeout: 30_000 });
  await expect(bloom).toContainText("v1", { timeout: 30_000 });

  hold = true;
  const more = await dragFiles(page, page.locator("main h1"), [audio("Paper moon.wav")]);
  await page.locator("main h1").dispatchEvent("drop", { dataTransfer: more });
  const pending = page.getByTestId("pending-uploads");
  await expect(pending).toContainText("Adding 1 track", { timeout: 15_000 });
  await pending.getByRole("button", { name: "Cancel all" }).click();
  await expect(page.getByText("Cancelled 1 upload and removed its track.")).toBeVisible();
  await page.reload();
  expect(await rowTitles(page)).toEqual(["Headlights", "Overpass", "Static bloom"]);
  await expect(bloom).toContainText("v1");
});

test("Try again on a dropped file waits its turn: still at most 3 uploads at once", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, DEV);
  await projectWith(page, `Crosswind ${Date.now()}`, ["01 Headlights.wav", "02 Overpass.wav"]);
  // Static bloom (a little longer, so its upload can be told apart) fails, with both automatic retries (#21); storage
  // holds the others.
  const bloomSize = wav(2).length;
  const held: { continue: () => Promise<void> }[] = [];
  let failures = 0;
  let release = false;
  await page.route(/127\.0\.0\.1:55340\//, (route) => {
    const r = route.request();
    if (r.method() !== "PUT") return route.continue();
    if (failures < 3 && r.postDataBuffer()?.length === bloomSize) {
      failures++;
      return route.abort();
    }
    return release ? route.continue() : void held.push(route);
  });

  const files = [audio("03 Static bloom.wav", wav(2)), audio("04 Paper moon.wav"), audio("05 Outro.wav"), audio("06 Coda.wav")];
  const dt = await dragFiles(page, page.locator("main h1"), files);
  await page.locator("main h1").dispatchEvent("drop", { dataTransfer: dt });
  const bloom = trackRows(page).filter({ hasText: "Static bloom" });
  await expect(bloom.getByText("The upload failed. Check your connection.")).toBeVisible({ timeout: 30_000 });
  // Its slot went to Coda: 3 held.
  await expect.poll(() => held.length, { timeout: 15_000 }).toBe(3);

  // Try again joins the queue behind the 3 running.
  await bloom.getByRole("button", { name: "Try again" }).click();
  await expect(bloom.getByText("Waiting")).toBeVisible();
  const pending = page.getByTestId("pending-uploads");
  await expect(pending).toContainText("3 uploading, 1 waiting");
  await page.waitForTimeout(500); // proves a 4th upload did NOT start: only time can show it
  expect(held.length).toBe(3);

  // One finishes: Static bloom starts in its slot.
  await held.shift()!.continue();
  await expect.poll(() => held.length, { timeout: 15_000 }).toBe(3);
  release = true;
  for (const r of held.splice(0)) await r.continue();
  await expect(pending).toHaveCount(0, { timeout: 30_000 });
  await page.reload();
  for (const t of ["Static bloom", "Paper moon", "Outro", "Coda"]) await expect(trackRows(page).filter({ hasText: t })).toContainText("v1");
});

// Uploads keep going while the engineer moves between projects (#365, mockup A): the queue lives in the /projects layout.
// On another project, the header shows an indicator with a panel; on the Projects page, the project's row shows them.

/** Holds every PUT to storage until `release` lets them through (or fails them), counting them. */
async function storageGate(page: Page) {
  const held: { continue: () => Promise<void>; abort: () => Promise<void> }[] = [];
  const gate = { puts: 0, fail: false, open: false, held };
  await page.route(/127\.0\.0\.1:55340\//, (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    gate.puts++;
    if (gate.open) return gate.fail ? route.abort() : route.continue();
    held.push(route);
  });
  return {
    puts: () => gate.puts,
    held: () => held.length,
    /** Lets the held PUTs (and later ones) through, or fails them. */
    release: async (fail = false) => {
      gate.open = true;
      gate.fail = fail;
      for (const r of held.splice(0)) await (fail ? r.abort() : r.continue());
    },
    hold: () => void (gate.open = false),
  };
}

const indicator = (page: Page) => page.getByTestId("uploads-indicator");
const toProjects = (page: Page) => page.locator("main").getByRole("link", { name: "Projects" }).click();
async function openProject(page: Page, title: string) {
  await page.getByRole("link", { name: title, exact: true }).first().click();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
}

test("an upload keeps going on another project, shown in the header and its panel, and finishes back on its page", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, DEV);
  const elsewhere = `Elsewhere ${Date.now()}`;
  const night = `Night drive ${Date.now()}`;
  await projectWith(page, elsewhere, ["01 Away.wav"]);
  await projectWith(page, night, ["01 Headlights.wav"]);
  const gate = await storageGate(page);
  const dt = await dragFiles(page, page.locator("main h1"), [audio("02 Tunnel lights.wav"), audio("03 Overpass.wav")]);
  await page.locator("main h1").dispatchEvent("drop", { dataTransfer: dt });
  await expect(page.getByTestId("pending-uploads")).toContainText("2 uploading", { timeout: 15_000 });
  await expect.poll(gate.held).toBe(2);
  await expect(indicator(page)).toHaveCount(0); // its own uploads show in its rows, not the header

  // The Projects page: the row's bar; then another project: the header's indicator, without asking.
  const asked: string[] = [];
  page.on("dialog", (d) => void (asked.push(d.message()), d.dismiss()));
  await toProjects(page);
  await expect(page.getByRole("row", { name: night }).getByTestId("row-uploads")).toContainText("Uploading 2 of 2 tracks · 0%");
  await openProject(page, elsewhere);
  await expect(page.getByTestId("pending-uploads")).toHaveCount(0); // another project's count doesn't show here
  await expect(indicator(page)).toContainText("Uploading 2 tracks");

  // The panel: a line per project with Open, and what still stops the uploads. No Cancel.
  await indicator(page).getByRole("button", { name: "Uploading 2 tracks" }).click();
  const panel = page.getByRole("dialog", { name: "Uploads in other projects" });
  await expect(panel).toContainText("2 of 3 at once");
  const line = panel.getByRole("listitem", { name: night });
  await expect(line).toContainText("2 uploading · ");
  await expect(panel).toContainText("Leaving Projects (Profile, Sign out) or closing the tab stops these uploads.");
  await expect(panel.getByRole("button")).toHaveCount(0);
  await line.getByRole("link", { name: "Open" }).click();
  await expect(page.getByRole("heading", { name: night, level: 1 })).toBeVisible();
  expect(asked).toEqual([]);

  // Back on the project: the same uploads, still running, never restarted. Let them through and they finish.
  await expect(indicator(page)).toHaveCount(0);
  await expect(page.getByTestId("pending-uploads")).toContainText("2 uploading");
  expect(gate.puts()).toBe(2);
  await gate.release();
  await expect(page.getByTestId("pending-uploads")).toHaveCount(0, { timeout: 30_000 });
  await expect(trackRows(page)).toHaveCount(3);
  for (const t of ["Tunnel lights", "Overpass"]) await expect(trackRows(page).filter({ hasText: t })).toContainText("v1");
});

test("finished uploads elsewhere say Uploaded, then go; a failed one stays red until its project is opened", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, DEV);
  const elsewhere = `Harbour ${Date.now()}`;
  const tide = `Tidewater ${Date.now()}`;
  await projectWith(page, elsewhere, ["01 Away.wav"]);
  await projectWith(page, tide, ["01 Tidewater.wav", "02 Reef.wav"]);
  const gate = await storageGate(page);
  const tidewater = trackRows(page).filter({ hasText: "Tidewater" });

  // A new version, finished while on another project: "Uploaded", then nothing.
  const one = await dragFiles(page, tidewater, [audio("Tidewater v2.wav")]);
  await tidewater.dispatchEvent("drop", { dataTransfer: one });
  await expect.poll(gate.held, { timeout: 15_000 }).toBe(1);
  await toProjects(page);
  await expect(page.getByRole("row", { name: tide }).getByTestId("row-uploads")).toContainText("Uploading 1 of 1 track");
  await openProject(page, elsewhere);
  await expect(indicator(page)).toContainText("Uploading 1 track");
  await gate.release();
  await expect(indicator(page)).toContainText("Uploaded", { timeout: 30_000 });
  await expect(indicator(page)).toHaveCount(0, { timeout: 10_000 });

  // A new track whose upload fails while away: red until its project is opened, where its row has Try again.
  gate.hold();
  await toProjects(page);
  await openProject(page, tide);
  const dt = await dragFiles(page, page.locator("main h1"), [audio("02 Static bloom.wav")]);
  await page.locator("main h1").dispatchEvent("drop", { dataTransfer: dt });
  await expect.poll(gate.held, { timeout: 15_000 }).toBe(1);
  await toProjects(page);
  await openProject(page, elsewhere);
  await gate.release(true);
  await expect(indicator(page)).toContainText("1 upload failed", { timeout: 30_000 });
  await indicator(page).getByRole("button", { name: "1 upload failed" }).click();
  await expect(page.getByRole("dialog", { name: "Uploads in other projects" }).getByRole("listitem", { name: tide })).toContainText("1 upload failed");
  // The Projects page shows the failure too (its row is back to its status).
  await page.keyboard.press("Escape");
  await toProjects(page);
  await expect(indicator(page)).toContainText("1 upload failed");
  await expect(page.getByRole("row", { name: tide }).getByTestId("row-uploads")).toHaveCount(0);
  await openProject(page, tide);
  await expect(page.getByText("The upload failed. Check your connection.")).toBeVisible();
  await expect(indicator(page)).toHaveCount(0);
  // Seen: it doesn't come back on another page.
  await toProjects(page);
  await openProject(page, elsewhere);
  await expect(indicator(page)).toHaveCount(0);
});

/** Slows every Server Action call (createTrack among them) by `ms`, so a drop's tracks are still being made. */
const slowActions = (page: Page, ms: number) =>
  page.route("**/*", async (route) => {
    const r = route.request();
    if (r.method() === "POST" && r.headers()["next-action"]) await new Promise((done) => setTimeout(done, ms));
    await route.fallback();
  });

test("Cancel all while a drop's tracks are still being made removes every one of them, none left waiting", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, DEV);
  await projectWith(page, `Ebb ${Date.now()}`, ["01 Headlights.wav", "02 Overpass.wav"]);
  await storageGate(page);
  await slowActions(page, 700);
  const dt = await dragFiles(page, page.locator("main h1"), ["03 A.wav", "04 B.wav", "05 C.wav", "06 D.wav"].map((n) => audio(n)));
  await page.locator("main h1").dispatchEvent("drop", { dataTransfer: dt });
  const pending = page.getByTestId("pending-uploads");
  // Each track is queued as it's made; none uploads until the drop's last track is made.
  await expect(pending).toContainText("Adding 1 track · 1 waiting", { timeout: 15_000 });
  await pending.getByRole("button", { name: "Cancel all" }).click(); // tracks 2-4 still being made
  await expect(pending).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByText(/^Adding \d+ tracks?…$/)).toHaveCount(0, { timeout: 15_000 });
  await expect(trackRows(page).getByText("Waiting")).toHaveCount(0);
  await expect(trackRows(page)).toHaveCount(2);
  await page.reload();
  expect(await rowTitles(page)).toEqual(["Headlights", "Overpass"]);
});

test("a new version waits its turn behind 3 uploads, then opens its track on that version (#365)", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, DEV);
  await projectWith(page, `Neap ${Date.now()}`, ["01 Headlights.wav", "02 Overpass.wav"]);
  const gate = await storageGate(page);
  const dt = await dragFiles(page, page.locator("main h1"), ["03 A.wav", "04 B.wav", "05 C.wav"].map((n) => audio(n)));
  await page.locator("main h1").dispatchEvent("drop", { dataTransfer: dt });
  await expect.poll(gate.held, { timeout: 15_000 }).toBe(3);

  // A fourth upload, a new version, waits: its row says so, and its upload doesn't start.
  const id = await overpassId(page);
  await expect(page).not.toHaveURL(new RegExp(`track=${id}`)); // on Headlights
  const overpass = trackRows(page).filter({ hasText: "Overpass" });
  const one = await dragFiles(page, overpass, [audio("Overpass v2.wav")]);
  await overpass.dispatchEvent("drop", { dataTransfer: one });
  await expect(overpass.getByText("Waiting")).toBeVisible();
  // A waiting track can't start a second upload: its ⋯ Upload is disabled (the row has no Upload button, #464).
  await overpass.getByRole("button", { name: "Actions for Overpass" }).click();
  await expect(page.getByRole("menuitem", { name: "Upload v2…" })).toBeDisabled();
  await page.keyboard.press("Escape");
  expect(gate.puts()).toBe(3);

  await gate.release();
  await expect(page.getByTestId("pending-uploads")).toHaveCount(0, { timeout: 30_000 });
  await expect.poll(gate.puts, { timeout: 15_000 }).toBe(4);
  await expect(page.getByRole("button", { name: "Upload v3 of Overpass" })).toBeVisible({ timeout: 30_000 });
  // Done, it opens Overpass (the page was on Headlights).
  await expect(page).toHaveURL(new RegExp(`track=${id}`));
  await expect(page.getByRole("heading", { name: "02 Overpass", level: 2 })).toBeVisible();
});

/** Overpass's track id, from its title link (shown while another track is selected). */
const overpassId = async (page: Page) =>
  new URL((await trackRows(page).filter({ hasText: "Overpass" }).getByRole("link", { name: "Overpass" }).getAttribute("href"))!, "http://x").searchParams.get("track");

test("Cancel all on one project leaves another project's uploading and waiting files alone (#365)", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page, DEV);
  const a = `Shoal ${Date.now()}`;
  const b = `Reef ${Date.now()}`;
  await projectWith(page, b, ["01 Headlights.wav", "02 Overpass.wav"]);
  await projectWith(page, a, ["01 Away.wav", "02 Back.wav"]);
  const gate = await storageGate(page);
  // A: four files, three uploading (held in storage) and one waiting.
  const four = await dragFiles(page, page.locator("main h1"), ["03 A.wav", "04 B.wav", "05 C.wav", "06 D.wav"].map((n) => audio(n)));
  await page.locator("main h1").dispatchEvent("drop", { dataTransfer: four });
  await expect(page.getByTestId("pending-uploads")).toContainText("Adding 4 tracks · 3 uploading, 1 waiting", { timeout: 15_000 });
  await expect.poll(gate.held, { timeout: 15_000 }).toBe(3);
  // B: two files, both waiting behind A's (the cap of 3 is across projects); then Cancel all on B.
  await toProjects(page);
  await openProject(page, b);
  let two: Awaited<ReturnType<typeof dragFiles>> | undefined;
  await expect(async () => {
    two = await dragFiles(page, page.locator("main h1"), ["03 E.wav", "04 F.wav"].map((n) => audio(n)));
    await expect(badge(page)).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await page.locator("main h1").dispatchEvent("drop", { dataTransfer: two });
  const pending = page.getByTestId("pending-uploads");
  await expect(pending).toContainText("Adding 2 tracks · 2 waiting", { timeout: 15_000 });
  await pending.getByRole("button", { name: "Cancel all" }).click();
  await expect(page.getByText("Cancelled 2 uploads and removed their tracks.")).toBeVisible({ timeout: 15_000 });
  await expect(trackRows(page)).toHaveCount(2);
  // A's are untouched: still 3 uploading and 1 waiting, in the header too.
  await expect(indicator(page)).toContainText("Uploading 4 tracks");
  await toProjects(page);
  await openProject(page, a);
  await expect(page.getByTestId("pending-uploads")).toContainText("Adding 4 tracks · 3 uploading, 1 waiting");
  expect(gate.puts()).toBe(3);
  // Let them through: all four of A's upload.
  await gate.release();
  await expect(page.getByTestId("pending-uploads")).toHaveCount(0, { timeout: 30_000 });
  await expect(trackRows(page)).toHaveCount(6);
  await expect(page.getByRole("button", { name: /^Upload mix of / })).toHaveCount(0);
});
