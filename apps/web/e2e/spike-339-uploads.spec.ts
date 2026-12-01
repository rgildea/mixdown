import { expect, test, type Locator, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { wav } from "./share";
import { PROJECT_URL, TRACK_URL, newProject } from "./projects";
import { DEV } from "./users";
import { LEAVE_UPLOADS_MESSAGE } from "../src/lib/drop-rules";
import { bytes, id3Frames, riffChunk, textBody, wav as taggedWavOf, wavFmt } from "../unit/tag-builders";

// Drop files on a project page (#329, mockup A): on the page they become new tracks at the end, uploaded one at a time
// with progress in their rows; on a track row, one file is its next version and several are refused; on a project row
// of the Projects page, they're added to that project. Add track takes several files too (329-phone). The labels' edge
// cases are in unit/drop-rules.spec.ts. The server checks membership as for any upload (server-checks.spec.ts).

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
  await page.goto("/projects/new");
  await page.getByLabel("Mix").setInputFiles(names.map((name) => ({ name, mimeType: "audio/wav", buffer: wav(1) })));
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByRole("button", { name: names.length > 1 ? `Create project and upload ${names.length} tracks` : "Create project" }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 30_000 });
  return new URL(page.url()).pathname;
}


// SPIKE #339 prototype, not for merge: the upload queue lives in the /projects layout, so a drop's upload keeps going
// while the engineer opens another project and the Projects page, and shows in its row again on the way back.
test("SPIKE #339: an upload keeps going while you visit another project, and its row shows it when you come back", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, DEV);
  const other = await projectWith(page, `Elsewhere ${Date.now()}`, ["01 Away.wav"]);
  const project = await projectWith(page, `Night drive ${Date.now()}`, ["01 Headlights.wav"]);
  // Hold the file's PUT to storage until we're back: the upload is mid-flight the whole time we're away.
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  let puts = 0;
  await page.route(/127\.0\.0\.1:55340\//, async (route) => {
    if (route.request().method() === "PUT") {
      puts++;
      await held;
    }
    await route.continue();
  });
  const dt = await dragFiles(page, page.locator("main h1"), [audio("02 Tunnel lights.wav")]);
  await page.locator("main h1").dispatchEvent("drop", { dataTransfer: dt });
  await expect(page.getByTestId("pending-uploads")).toContainText("1 uploading", { timeout: 15_000 });
  await expect.poll(() => puts).toBe(1);

  // No confirm now: moving around /projects keeps the uploads.
  const asked: string[] = [];
  page.on("dialog", (d) => void (asked.push(d.message()), d.dismiss()));
  await page.locator("main").getByRole("link", { name: "Projects" }).click();
  await expect(page).toHaveURL(/\/projects$/);
  await page.getByRole("link", { name: /^Elsewhere/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`${other}`));
  await expect(page.getByTestId("pending-uploads")).toHaveCount(0); // another project's count doesn't show here
  await page.locator("main").getByRole("link", { name: "Projects" }).click();
  await page.getByRole("link", { name: /^Night drive/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`${project}`));
  expect(asked).toEqual([]);
  // Back on the project: the same upload, still running. Let it through and it finishes as a new track.
  await expect(page.getByTestId("pending-uploads")).toContainText("1 uploading");
  expect(puts).toBe(1); // never restarted
  release();
  await expect(trackRows(page)).toHaveCount(2);
  await expect(page.getByTestId("pending-uploads")).toHaveCount(0, { timeout: 30_000 });
  await expect(trackRows(page).filter({ hasText: "Tunnel lights" })).not.toContainText("No mix yet");
});
