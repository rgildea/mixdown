import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { wav as plainWav } from "./share";
import { openAddTrack, TRACK_URL } from "./projects";
import { DEV } from "./users";
import { bytes, id3Frames, riffChunk, textBody, wav, wavFmt } from "../unit/tag-builders";
import { pickedUp } from "./reorder";

// Show a file's tags and prefill from them (#253, mockup A). The rules' edge cases are in unit/tag-rules.spec.ts; these
// prove the New project and Add track forms read the tags in the browser and use them as the mockups say.

type Tags = { title?: string; artist?: string; album?: string; albumArtist?: string; track?: string; isrc?: string };
const FRAME: Record<keyof Tags, string> = { title: "TIT2", artist: "TPE1", album: "TALB", albumArtist: "TPE2", track: "TRCK", isrc: "TSRC" };

/** A one-second WAV with an ID3v2.4 tag in an `id3 ` chunk after the audio, as DAWs and ffmpeg write it. */
function taggedWav(tags: Tags): Buffer {
  const frames = (Object.keys(tags) as (keyof Tags)[]).map((k) => ({ id: FRAME[k], body: textBody(3, tags[k]!) }));
  return wav(wavFmt(), riffChunk("data", Buffer.alloc(44100 * 4)), riffChunk("id3 ", bytes(id3Frames(4, ...frames))));
}
const file = (name: string, tags?: Tags) => ({ name, mimeType: "audio/wav", buffer: tags ? taggedWav(tags) : plainWav(1) });

const fileRows = (page: Page) => page.getByRole("list", { name: "Tracks" }).getByRole("listitem");
const rowOf = (page: Page, name: string) => page.getByRole("listitem", { name, exact: true });
const values = (page: Page) => fileRows(page).getByRole("textbox").evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));

test("several tagged files: track number order, tag titles, album and album artist fill the project; it creates them", async ({ page }) => {
  test.setTimeout(90_000);
  const album = `Night drive ${Date.now()}`;
  const common = { album, albumArtist: "The Lanterns", artist: "The Lanterns" };
  await signIn(page, DEV);
  await page.goto("/projects/new");
  await page.getByLabel("Mix").setInputFiles([
    file("a_static.wav", { ...common, title: "Static bloom", track: "3/3" }),
    file("b_hdl.wav", { ...common, title: "Headlights", track: "1/3", isrc: "GBXYZ2600001" }),
    file("c_ovp.wav", { ...common, title: "Overpass", track: "2/3" }),
  ]);
  await expect(fileRows(page)).toHaveCount(3);
  await expect(page.getByText("3 files, ordered by their track number tags")).toBeVisible();
  expect(await values(page)).toEqual(["Headlights", "Overpass", "Static bloom"]);
  await expect(rowOf(page, "b_hdl.wav").getByText("Title tag", { exact: true })).toBeVisible();

  // The tag list opens in place: only the fields the file has, values as stored.
  const toggle = rowOf(page, "b_hdl.wav").getByRole("button", { name: "6 tags" });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByLabel("Tags in b_hdl.wav")).toContainText("GBXYZ2600001");
  await expect(page.getByLabel("Tags in b_hdl.wav")).toContainText("Album artist");
  await expect(page.getByLabel("Tags in b_hdl.wav")).not.toContainText("Genre");

  await expect(page.getByLabel("Title", { exact: true })).toHaveValue(album);
  await expect(page.getByText("From the album tag, the same on all 3 files.")).toBeVisible();
  await expect(page.getByLabel("Artist")).toHaveValue("The Lanterns");
  await expect(page.getByText("From the album artist tag, the same on all 3 files. Shown to your client.")).toBeVisible();

  // Typed wins and loses its chip; clearing it brings the title tag back.
  const second = fileRows(page).nth(1).getByRole("textbox");
  await second.fill("Overpass (radio)");
  await expect(rowOf(page, "c_ovp.wav").getByText("Title tag", { exact: true })).toHaveCount(0);
  await second.fill("");
  await second.blur();
  await expect(second).toHaveValue("Overpass");
  await expect(rowOf(page, "c_ovp.wav").getByText("Title tag", { exact: true })).toBeVisible();
  await second.fill("Overpass (radio)");

  await page.getByRole("button", { name: "Create project and upload 3 tracks" }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 60_000 });
  await expect(page.getByRole("heading", { name: album, level: 1 })).toBeVisible();
  const sheet = page.getByRole("table", { name: "Tracks" });
  expect(await sheet.locator("tr[data-track-row]").evaluateAll((rows) => rows.map((r) => r.getAttribute("aria-label")))).toEqual([
    "Headlights",
    "Overpass (radio)",
    "Static bloom",
  ]);
});

test("files that disagree: project fields stay empty, the hints list what was found; file-name order", async ({ page }) => {
  await signIn(page, DEV);
  await page.goto("/projects/new");
  await page.getByLabel("Mix").setInputFiles([
    file("C_last_light.wav"),
    file("A_harbour.wav", { title: "Harbour lights", artist: "Low Tide Club", album: "Harbour", track: "1" }),
    file("B_tide.wav", { title: "Tide song", artist: "Low Tide Club feat. Ana", album: "Tide" }),
  ]);
  await expect(fileRows(page)).toHaveCount(3);
  await expect(page.getByText("3 files, ordered by file name")).toBeVisible();
  expect(await values(page)).toEqual(["Harbour lights", "Tide song", "C_last_light"]);
  await expect(page.getByText("Not every file has a track number tag, so they're in file-name order.")).toBeVisible();
  await expect(rowOf(page, "C_last_light.wav").getByText("No tags", { exact: true })).toBeVisible();

  await expect(page.getByLabel("Title", { exact: true })).toHaveValue("");
  await expect(page.getByText("The single or album name your client sees. The files don't share an album tag.")).toBeVisible();
  await expect(page.getByLabel("Artist")).toHaveValue("");
  await expect(page.getByText("Shown to your client. The files name different artists: Low Tide Club (1), Low Tide Club feat. Ana (1).")).toBeVisible();
});

test("no file has tags: one quiet line, nothing per row", async ({ page }) => {
  await signIn(page, DEV);
  await page.goto("/projects/new");
  await page.getByLabel("Mix").setInputFiles([file("01 Headlights.wav"), file("02 Overpass.wav")]);
  await expect(fileRows(page)).toHaveCount(2);
  await expect(page.getByText("No tags in these files. Titles come from the file names.")).toBeVisible();
  await expect(page.getByText("Title tag", { exact: true })).toHaveCount(0);
  await expect(page.getByText("No tags", { exact: false })).toHaveCount(1); // only the line under the list
  await expect(page.getByText("The single or album name your client sees.", { exact: true })).toBeVisible();
});

test("one file: its title tag names the single, its tags show under the picker; a long tag is cut to 200", async ({ page }) => {
  await signIn(page, DEV);
  await page.goto("/projects/new");
  await page.getByLabel("Mix").setInputFiles(file("gl_master.wav", { title: "Gold leaf", artist: "R. G." }));
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue("Gold leaf");
  await expect(page.getByText("From the file's title tag. The single or album name your client sees.")).toBeVisible();
  await expect(page.getByLabel("Artist")).toHaveValue("R. G.");
  await expect(page.getByText("From the artist tag. Shown to your client.")).toBeVisible();
  await expect(page.getByLabel("Tags in gl_master.wav")).toContainText("Gold leaf");

  // Prefilled values meet the same limits as typed ones.
  await page.getByRole("button", { name: "Remove gl_master.wav" }).click();
  await page.getByLabel("Mix").setInputFiles(file("long.wav", { title: "x".repeat(300) }));
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue("x".repeat(200));
});

test("Add track: the title tag fills the title (no artist, no order), typed text is kept, clearing goes back", async ({ page }) => {
  await signIn(page, DEV);
  await openAddTrack(page);
  const title = page.getByLabel("Track title");
  await page.getByLabel("Mix file").setInputFiles(file("static_bloom_v1.wav", { title: "Static Bloom", artist: "The Lanterns", track: "4" }));
  await expect(title).toHaveValue("Static Bloom");
  await expect(page.getByText("From the file's title tag. Type to change it; clear it to go back to the tag.")).toBeVisible();
  await expect(page.getByLabel("Tags in static_bloom_v1.wav")).toContainText("The Lanterns");

  await title.fill("Static bloom (edit)");
  await page.getByLabel("Mix file").setInputFiles(file("other.wav", { title: "Other" }));
  await expect(page.getByLabel("Tags in other.wav")).toBeVisible();
  await expect(title).toHaveValue("Static bloom (edit)"); // typed: never overwritten
  await title.fill("");
  await title.blur();
  await expect(title).toHaveValue("Other");

  await page.getByLabel("Mix file").setInputFiles(file("03 Plain mix.wav"));
  await expect(title).toHaveValue("Plain mix");
  await expect(page.getByText("From the file name. Type to change it; clear it to go back to the file name.")).toBeVisible();
  await expect(page.getByLabel(/^Tags in /)).toHaveCount(0);
});

test("after a reordered list is emptied, the next files are put in track number order again", async ({ page }) => {
  await signIn(page, DEV);
  await page.goto("/projects/new");
  await page.getByLabel("Mix").setInputFiles([file("a.wav"), file("b.wav")]);
  await page.getByRole("button", { name: "Move b", exact: true }).focus();
  await page.keyboard.press("Space");
  await pickedUp(page, "b: 02 of 02."); // an arrow before that is ignored (#438)
  await page.keyboard.press("ArrowUp");
  await expect(page.getByText("b: 01 of 02.", { exact: true })).toBeAttached();
  await page.keyboard.press("Space");
  await expect(fileRows(page).first()).toHaveAttribute("aria-label", "b.wav");
  await page.getByRole("button", { name: "Remove a.wav" }).click();
  await page.getByRole("button", { name: "Remove b.wav" }).click();

  await page.getByLabel("Mix").setInputFiles([file("x.wav", { title: "Two", track: "2" }), file("y.wav", { title: "One", track: "1" })]);
  await expect(page.getByText("2 files, ordered by their track number tags")).toBeVisible();
  expect(await values(page)).toEqual(["One", "Two"]);
});
