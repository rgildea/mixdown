import { expect, test, type Browser, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { clientPage, engineerShares, wav } from "./share";
import { adminSql } from "./tamper";

// Extra files in a delivery (#358, ADR 0025, mockup B approved in PR #545): uploaded from the release page, listed with
// size and SHA-256, released after the tracks and downloaded by the client byte for byte under their name; Remove on a
// file the active delivery lists keeps it for that delivery and drops it from the next. The caps and the delete refusal
// are pgTAP's (delivery_files.test.sql); the size rules' edge cases are unit tests (delivery-file-rules.spec.ts).

const PDF = { name: "credits_and_splits.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 credits " + "x".repeat(4000)) };
const ART = { name: "artwork 3000px ✓.jpg", mimeType: "image/jpeg", buffer: Buffer.from([0xff, 0xd8, 0xff, ...Array(9000).fill(7)]) };
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

const extras = (page: Page) => page.getByTestId("extra-files");
const files = (page: Page) => page.getByRole("region", { name: "Files" });

async function clientOpens(browser: Browser, sharePath: string) {
  const { ctx, page } = await clientPage(browser);
  await page.goto(sharePath);
  await page.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(page).toHaveURL(/\/review\//);
  return { ctx, client: page };
}

test("extra files upload on the release page, go out with the tracks, and download as they are (#358)", async ({ page, browser }) => {
  test.slow(); // two sessions, uploads and two releases
  const { sharePath, projectUrl, projectId } = await engineerShares(page, `Extras ${Date.now()}`);
  await page.goto(`${projectUrl}/delivery`);
  await expect(extras(page)).toContainText("0 GB of 20 GB");
  // The picker is visually hidden, so tabbing to it rings its drop zone instead (#689).
  const picker = extras(page).getByLabel("choose files");
  const zone = picker.locator("..");
  await expect(picker).toBeEnabled(); // once hydrated (#787)
  await expect(zone).toHaveCSS("outline-style", "none");
  await picker.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(picker).toBeFocused();
  await expect(zone).toHaveCSS("outline-style", "solid");
  await picker.setInputFiles([PDF, ART]);
  const rows = extras(page).getByTestId("extra-file");
  // Stored: its full hash is behind Details under the list, not on the row (#700).
  await expect(extras(page).getByTestId("file-hashes")).toContainText(sha(PDF.buffer), { timeout: 30_000 });
  await expect(rows.filter({ hasText: PDF.name })).not.toContainText("sha ");
  await expect(rows.filter({ hasText: ART.name })).toContainText("9 KB");
  await expect(rows).toHaveCount(2);
  // Stored exactly: storage's own SHA-256 is what the row saves.
  expect(adminSql(`select string_agg(sha256, ',' order by file_name) from public.delivery_files where project_id = '${projectId}'`)).toBe(
    [sha(ART.buffer), sha(PDF.buffer)].join(","),
  );

  await page.getByRole("radio", { name: /Free download/ }).check();
  await page.getByRole("button", { name: /^Release (files|to )/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Delivery" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Released" }).locator('[data-testid="download-file"][data-kind="file"]')).toHaveCount(2);
  await expect(page.getByText(/1 track and 2 extra files/)).toBeVisible();

  const { ctx, client } = await clientOpens(browser, sharePath);
  await expect(files(client)).toContainText("1 track and 2 extra files");
  // On a narrow phone a long name is cut in the middle and keeps its end, which tells the files apart (#701 C8).
  await client.setViewportSize({ width: 320, height: 700 });
  await expect(files(client).getByTestId("file-name-end").filter({ hasText: /^_and_splits\.pdf$/ })).toBeInViewport();
  await client.setViewportSize({ width: 1280, height: 720 });
  const fromStorage = client.waitForResponse((r) => /^http:\/\/127\.0\.0\.1:55340\//.test(r.url()));
  const saved = client.waitForEvent("download");
  await files(client).getByRole("button", { name: `Download ${ART.name}` }).click();
  const file = await saved;
  // Saved under its own name (checked on the header: Chromium names a non-ASCII download "download" when the container's
  // locale isn't UTF-8, as download.spec.ts notes), as an attachment whatever its type.
  expect((await fromStorage).headers()["content-disposition"]).toBe(
    `attachment; filename="artwork 3000px _.jpg"; filename*=UTF-8''artwork%203000px%20%E2%9C%93.jpg`,
  );
  expect((await readFile((await file.path())!)).equals(ART.buffer)).toBe(true); // byte for byte

  // Release again without the PDF: Remove keeps it for the active delivery, which still downloads it…
  await page.getByRole("link", { name: "Release again…" }).click();
  await extras(page).getByRole("button", { name: `Remove ${PDF.name}` }).click();
  await expect(rows).toHaveCount(1);
  const pdfItem = adminSql(
    `select i.id from public.delivery_items i join public.deliveries d on d.id = i.delivery_id
     where d.project_id = '${projectId}' and d.withdrawn_at is null and d.replaced_by is null and i.file_name = '${PDF.name}'`,
  );
  expect((await client.request.get(`/api/deliveries/items/${pdfItem}/download`)).status()).toBe(200);
  // …and the new release leaves it out, and its row goes.
  await page.getByRole("radio", { name: /Free download/ }).check();
  await page.getByRole("button", { name: /^Release (files|to )/ }).click();
  await expect(page.getByRole("region", { name: "Released" }).locator('[data-testid="download-file"][data-kind="file"]')).toHaveCount(1);
  expect(adminSql(`select count(*) from public.delivery_files where project_id = '${projectId}'`)).toBe("1");
  await client.reload();
  await expect(files(client)).toContainText("1 track and 1 extra file");
  await expect(files(client)).not.toContainText(PDF.name);
  await ctx.close();
});

test("extra files go up from the project before any release, and say what waits for the next one (#576)", async ({ page }) => {
  test.slow(); // uploads and a release
  const { projectUrl, projectId } = await engineerShares(page, `Extras early ${Date.now()}`);
  await page.goto(projectUrl);
  await expect(page.getByTestId("extra-files-line")).toHaveCount(0);
  const dialog = page.getByRole("dialog", { name: "Extra files" });
  await page.getByRole("button", { name: "Project actions" }).click();
  await page.getByRole("menuitem", { name: "Extra files…" }).click();
  await expect(dialog).toContainText("They go out with the next release");
  await extras(page).getByLabel("choose files").setInputFiles([PDF, ART]);
  const rows = extras(page).getByTestId("extra-file");
  await expect(extras(page).getByTestId("file-hashes")).toContainText(sha(PDF.buffer), { timeout: 30_000 });
  await expect(rows.filter({ hasText: ART.name })).toContainText("9 KB");
  // Before any release, no Released / Next release tags.
  await expect(extras(page)).not.toContainText("Released");

  // A stem dropped on the dialog lands in the list, not also as a new track: the page's own drop turns an audio file
  // into a track (#329), so this fails if the dialog let the drop through.
  const tracksBefore = adminSql(`select count(*) from public.tracks where project_id = '${projectId}'`);
  const stem = wav(0.1);
  await dialog.evaluate((el, f) => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(f.bytes)], f.name, { type: "audio/wav" }));
    for (const type of ["dragenter", "dragover", "drop"]) el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
  }, { name: "stem_vox.wav", bytes: [...stem] });
  await expect(extras(page).getByTestId("file-hashes")).toContainText(sha(stem), { timeout: 30_000 });
  expect(adminSql(`select count(*) from public.tracks where project_id = '${projectId}'`)).toBe(tracksBefore);
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(page.getByTestId("extra-files-line")).toHaveText("3 extra files ready for release · 30 KB");

  // The release form shows the same list; releasing sends them.
  await page.goto(`${projectUrl}/delivery`);
  await expect(extras(page).getByTestId("extra-file")).toHaveCount(3);
  await page.getByRole("radio", { name: /Free download/ }).check();
  await page.getByRole("button", { name: /^Release (files|to )/ }).click();
  await expect(page.getByRole("region", { name: "Released" }).locator('[data-testid="download-file"][data-kind="file"]')).toHaveCount(3);

  // Back on the project nothing waits; a file added now waits for the next release, and the dialog says which is which.
  await page.goto(projectUrl);
  await expect(page.getByTestId("extra-files-line")).toHaveCount(0);
  await page.getByRole("button", { name: "Project actions" }).click();
  await page.getByRole("menuitem", { name: "Extra files…" }).click();
  const STEMS = { name: "stems.zip", mimeType: "application/zip", buffer: Buffer.from("PK" + "s".repeat(3000)) };
  await extras(page).getByLabel("choose files").setInputFiles([STEMS]);
  await expect(rows.filter({ hasText: STEMS.name })).toContainText("Next release", { timeout: 30_000 });
  await expect(rows.filter({ hasText: PDF.name })).toContainText("Released");
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(page.getByTestId("extra-files-line")).toHaveText("1 extra file waits for the next release · 3 KB");
});
