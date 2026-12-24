import { expect, test, type Locator, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { wav } from "./share";
import { addTrack, newProject, openNewProject, TRACK_URL } from "./projects";
import { DEV } from "./users";
import { pickedUp } from "./reorder";

// Drop files to start a project (#328, mockup A): one track per file, titled from the file name, in file-name order,
// reorderable, then uploaded in the project's rows (#351) with a Try again per file. Title rules' edge cases: unit/track-file-rules.

type Drop = { name: string; type: string; base64: string };
const audio = (name: string, seconds = 1): Drop => ({ name, type: "audio/wav", base64: wav(seconds).toString("base64") });
const text = (name: string): Drop => ({ name, type: "text/plain", base64: Buffer.from("not audio").toString("base64") });

/** Drags files from "the desktop" over the page (dragenter, dragover); returns the DataTransfer to drop. */
async function dragFiles(page: Page, files: Drop[]) {
  const dataTransfer = await page.evaluateHandle((files) => {
    const dt = new DataTransfer();
    for (const f of files) {
      const bytes = Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0));
      dt.items.add(new File([bytes], f.name, { type: f.type }));
    }
    return dt;
  }, files);
  await page.dispatchEvent("main", "dragenter", { dataTransfer, clientX: 400, clientY: 300 });
  await page.dispatchEvent("main", "dragover", { dataTransfer, clientX: 400, clientY: 300 });
  return dataTransfer;
}

const fileRows = (page: Page) => page.getByRole("list", { name: "Tracks" }).getByRole("listitem");
const titleOf = (page: Page, file: string) => fileRows(page).filter({ has: page.getByText(file, { exact: false }) }).getByRole("textbox");

test("files dropped on Projects open New project with one track each, in file-name order; non-audio is left out", { tag: "@webkit" }, async ({ page }) => {
  await signIn(page, DEV);
  await page.goto("/projects");
  await expect(page.getByText("Drop mixes here to start a project, or on a project to add tracks.")).toBeVisible();

  const dt = await dragFiles(page, [audio("10 Outro.wav"), text("notes.txt"), audio("01 Headlights.wav"), audio("2 - Overpass.wav")]);
  await expect(page.getByTestId("new-project-slot")).toHaveText("Drop to start a new project · 4 files");
  await expect(page.getByText("New project · 4 files", { exact: true })).toBeVisible(); // the badge by the pointer
  await page.dispatchEvent("main", "drop", { dataTransfer: dt });

  await expect(page.getByRole("dialog", { name: "New project" })).toBeVisible(); // a dialog over Projects (#534)
  await expect(fileRows(page)).toHaveCount(3);
  // File-name order, numbers as numbers; titles lose the leading track number.
  expect(await fileRows(page).evaluateAll((rows) => rows.map((r) => r.getAttribute("aria-label")))).toEqual([
    "01 Headlights.wav",
    "2 - Overpass.wav",
    "10 Outro.wav",
  ]);
  expect(await fileRows(page).getByRole("textbox").evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))).toEqual([
    "Headlights",
    "Overpass",
    "10 Outro",
  ]);
  await expect(page.getByText("Left out notes.txt: not an audio file we can play.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Create project and upload 3 tracks" })).toBeVisible();

  // The list replaced Choose files, which had focus: it moves to the list's first button (#901).
  await expect(page.getByRole("button", { name: "Move Headlights", exact: true })).toBeFocused();

  // The dialog takes drops too: new files go after the listed ones.
  const more = await dragFiles(page, [audio("03 Coda.wav")]);
  await page.dispatchEvent("main", "drop", { dataTransfer: more });
  await expect(fileRows(page)).toHaveCount(4);
  await expect(fileRows(page).last()).toHaveAttribute("aria-label", "03 Coda.wav");
  await expect(page.getByText("Left out notes.txt")).toHaveCount(0); // the note is about the last drop
});

test("New project and Add tracks start on Choose files, and picking from the keyboard keeps focus in the dialog (#889, #901)", { tag: "@webkit" }, async ({ page }) => {
  await signIn(page, DEV);
  // Listening from the start: a waitForEvent just before Enter can lose the race, and the browser then cancels the picker.
  let name = "";
  page.on("filechooser", (chooser) => chooser.setFiles({ name, mimeType: "audio/wav", buffer: wav(1) }));
  const pickWithKeyboard = async (dialog: Locator, file: string) => {
    name = file;
    await expect(dialog.getByRole("button", { name: "Choose files" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialog.getByText(name)).toBeVisible();
  };

  // The picked file replaces Choose files, and a second one replaces that with the list: focus goes to the first button.
  const create = await openNewProject(page);
  await pickWithKeyboard(create, "Headlights.wav");
  await expect(create.getByRole("button", { name: "Add files" })).toBeFocused();
  name = "Overpass.wav";
  await page.keyboard.press("Enter");
  await expect(fileRows(page)).toHaveCount(2);
  await expect(create.getByRole("button", { name: "Move Headlights", exact: true })).toBeFocused();

  await newProject(page, `Low sun ${Date.now()}`);
  await addTrack(page, "Overpass", { name: "Overpass.wav", mimeType: "audio/wav", buffer: wav(1) }); // so the header has Add track
  await page.getByRole("button", { name: "Add track", exact: true }).click();
  await pickWithKeyboard(page.getByRole("dialog", { name: "Add tracks" }), "Coda.wav");
  await expect(page.getByRole("button", { name: "Move Coda", exact: true })).toBeFocused();
});

test("Back from a project just created shows it on Projects, without files and with them (#888)", async ({ page }) => {
  await signIn(page, DEV);
  const row = (title: string) => page.getByRole("table", { name: "Projects" }).getByRole("row").filter({ hasText: title });

  const empty = `Slack tide ${Date.now()}`;
  await newProject(page, empty);
  await page.goBack();
  await expect(page).toHaveURL("/projects");
  await expect(row(empty)).toBeVisible();

  // The list now has a project in it; the next one is made from files.
  const album = `Night ferry ${Date.now()}`;
  const dialog = await openNewProject(page);
  await dialog
    .getByTestId("add-files-input")
    .setInputFiles(["01 Headlights.wav", "02 Overpass.wav"].map((name) => ({ name, mimeType: "audio/wav", buffer: wav(1) })));
  await dialog.getByLabel("Title", { exact: true }).fill(album);
  await dialog.getByRole("button", { name: "Create project and upload 2 tracks" }).click();
  await expect(page).toHaveURL(TRACK_URL);
  await page.goBack();
  await expect(page).toHaveURL("/projects");
  await expect(row(album).getByTestId("project-meta")).toHaveText("2 tracks"); // its tracks, not the list from before they were made
  await expect(row(empty)).toBeVisible();
  await expect(page.getByRole("dialog")).toBeHidden();
});

test("several files: reorder and rename, create, they upload; a failed file retries without duplicates", async ({ page }) => {
  test.setTimeout(90_000);
  const title = `Night drive ${Date.now()}`;
  await signIn(page, DEV);
  const dialog = await openNewProject(page);
  await dialog.getByTestId("add-files-input").setInputFiles(
    // Headlights is a little longer, so its upload can be told apart: up to 3 go at once (#338), in no fixed order.
    ["01 Headlights.wav", "02 Overpass.wav", "03 Long way round.wav"].map((name) => ({ name, mimeType: "audio/wav", buffer: wav(name.includes("Headlights") ? 3 : 2) })),
  );
  await expect(fileRows(page)).toHaveCount(3);

  // Keyboard reorder, as on the project page: Long way round to the top.
  await page.getByRole("button", { name: "Move Long way round" }).focus();
  const said = (text: string) => expect(page.getByText(text, { exact: true })).toBeAttached();
  await page.keyboard.press("Space");
  await pickedUp(page, "Long way round: 03 of 03."); // an arrow before that is ignored
  await page.keyboard.press("ArrowUp");
  await said("Long way round: 02 of 03.");
  await page.keyboard.press("ArrowUp");
  await said("Long way round: 01 of 03.");
  await page.keyboard.press("Space");
  await expect(fileRows(page).first()).toHaveAttribute("aria-label", "03 Long way round.wav");
  await titleOf(page, "02 Overpass.wav").fill("Overpass (mix 4)");
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByLabel("Artist").fill("The Lanterns");

  // Headlights' upload to storage fails, and so do both automatic retries (#21).
  const headlights = wav(3).length;
  let failures = 0;
  await page.route(/127\.0\.0\.1:55340\//, (route) => {
    const r = route.request();
    if (r.method() === "PUT" && failures < 3 && r.postDataBuffer()?.length === headlights) {
      failures++;
      return route.abort();
    }
    return route.continue();
  });
  await page.getByRole("button", { name: "Create project and upload 3 tracks" }).click();

  // The project opens on track 01 at once (#351); the files upload in its rows, up to 3 at a time.
  await expect(page).toHaveURL(TRACK_URL, { timeout: 30_000 });
  const opened = page.url();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  await expect(page.getByText("The Lanterns · 3 tracks")).toBeVisible();
  const sheet = page.getByRole("table", { name: "Tracks" });
  const row = (name: string) => sheet.locator("tr[data-track-row]").filter({ hasText: name });
  await expect(row("Headlights").getByText("The upload failed. Check your connection.")).toBeVisible({ timeout: 30_000 });
  // The queue moves on past the failed file.
  await expect(row("Overpass (mix 4)")).toContainText("v1", { timeout: 30_000 });
  await expect(row("Long way round")).toContainText("v1", { timeout: 30_000 });

  // New project's tracks stay if an upload fails or is cancelled: no Remove track, unlike a dropped file's (#344).
  await expect(row("Headlights").getByRole("button", { name: /^Remove track/ })).toHaveCount(0);
  await expect(page.getByTestId("pending-uploads")).toHaveCount(0); // and no Cancel all
  await row("Headlights").getByRole("button", { name: "Try again" }).click();
  await expect(row("Headlights")).toContainText("v1", { timeout: 30_000 });

  // One project, three tracks in the order given, each with its mix: no duplicate from the retry. (Try again opened
  // Headlights, as a row's retry does; the project opened on track 01.)
  await page.goto(opened);
  await expect(sheet.locator("tr[data-track-row]")).toHaveCount(3);
  expect(await sheet.locator("tr[data-track-row]").evaluateAll((rows) => rows.map((r) => r.getAttribute("aria-label")))).toEqual([
    "Long way round",
    "Headlights",
    "Overpass (mix 4)",
  ]);
  await expect(page.getByRole("button", { name: /^Upload mix of / })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Mix" })).toContainText("03 Long way round"); // opens track 01
});

test("one file fills the project title from its name until you type; a second file makes the list", { tag: "@webkit" }, async ({ page }) => {
  await signIn(page, DEV);
  const dialog = await openNewProject(page);
  const titleField = page.getByLabel("Title", { exact: true });
  await dialog.getByTestId("add-files-input").setInputFiles({ name: "01 Gold leaf master v2.wav", mimeType: "audio/wav", buffer: wav(1) });
  await expect(titleField).toHaveValue("Gold leaf master v2");
  await expect(page.getByText("From the file name. The single or album name your client sees.")).toBeVisible();
  await expect(fileRows(page)).toHaveCount(0); // one file: no list

  await page.getByRole("button", { name: "Remove 01 Gold leaf master v2.wav" }).click();
  await expect(titleField).toHaveValue("");

  // A second file makes an album: a title that only came from the first file's name goes, to be typed.
  await dialog.getByTestId("add-files-input").setInputFiles({ name: "01 Headlights.wav", mimeType: "audio/wav", buffer: wav(1) });
  await expect(titleField).toHaveValue("Headlights");
  await dialog.getByTestId("add-files-input").setInputFiles({ name: "02 Overpass.wav", mimeType: "audio/wav", buffer: wav(1) });
  await expect(fileRows(page)).toHaveCount(2);
  await expect(titleField).toHaveValue("");
  await page.getByRole("button", { name: "Remove 02 Overpass.wav" }).click();
  await page.getByRole("button", { name: "Remove 01 Headlights.wav" }).click();
  await expect(fileRows(page)).toHaveCount(0);

  await titleField.fill("Gold leaf"); // focus is in the field, and stays there when the file arrives (#901)
  await dialog.getByTestId("add-files-input").setInputFiles({ name: "gold leaf.wav", mimeType: "audio/wav", buffer: wav(1) });
  await expect(page.getByRole("button", { name: "Remove gold leaf.wav" })).toBeVisible();
  await expect(titleField).toHaveValue("Gold leaf"); // typed: kept
  await expect(titleField).toBeFocused();
  await dialog.getByTestId("add-files-input").setInputFiles({ name: "gold leaf (instrumental).wav", mimeType: "audio/wav", buffer: wav(1) });
  await expect(fileRows(page)).toHaveCount(2);
  await expect(titleField).toHaveValue("Gold leaf");
  await expect(page.getByRole("button", { name: "Create project and upload 2 tracks" })).toBeVisible();
});

test("cancelling the file picker keeps the dialog and what was typed; Escape still closes it (#906)", async ({ page }) => {
  test.setTimeout(60_000);
  await signIn(page, DEV);
  // No filechooser listener: headless Chromium then cancels the picker itself, a real cancel event on the input.
  const cancelPicker = async (dialog: Locator, button: string) => {
    const input = await dialog.getByTestId("add-files-input").elementHandle();
    await input!.evaluate((el) => el.addEventListener("cancel", () => el.setAttribute("data-cancelled", ""), { once: true }));
    await dialog.getByRole("button", { name: button, exact: true }).click();
    await expect.poll(() => input!.evaluate((el) => el.hasAttribute("data-cancelled"))).toBe(true);
    await expect(dialog).toBeVisible();
  };
  const escape = async (dialog: Locator) => {
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  };

  const create = await openNewProject(page);
  await create.getByLabel("Title", { exact: true }).fill("Low sun");
  await cancelPicker(create, "Choose files");
  await expect(create.getByLabel("Title", { exact: true })).toHaveValue("Low sun");
  await escape(create);

  await newProject(page, `Low sun ${Date.now()}`);
  await addTrack(page, "Overpass", { name: "Overpass.wav", mimeType: "audio/wav", buffer: wav(1) });
  await page.getByRole("button", { name: "Add track", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add tracks" });
  await cancelPicker(add, "Choose files");
  await escape(add);

  await page.getByRole("button", { name: "Upload v2 of Overpass" }).click();
  const version = page.getByRole("dialog", { name: "Upload v2 of Overpass" });
  await cancelPicker(version, "Choose file");
  await escape(version);
});
