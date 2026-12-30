import { expect, test, type Browser, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { CLIENT_MIX, clientPage, engineerShares } from "./share";
import { adminSql } from "./tamper";

// Download all (#384, ADR 0025, mockups in docs/specs/384-download-all): the client's released files as one zip, built
// in the browser from each file's presigned GET and streamed to disk, every file byte for byte under its released name,
// each one's link handed out (and logged) by the per-file route. Both save paths: the browser's own download through the
// worker (Safari, Firefox; here by hiding the File System Access API) and a picked file (Chrome, Edge; the Save dialog
// can't be driven headless, so a stand-in handle collects what's written). The zip's format, names and clashes are
// unit tests (zip-rules.spec.ts, zip-writer.spec.ts, which opens the zips in a real reader); the log's wording is
// delivery-log-rules.spec.ts.

test.describe.configure({ mode: "parallel" });

const PDF = { name: "credits.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 credits " + "x".repeat(3000)) };
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const files = (page: Page) => page.getByRole("region", { name: "Files" });

/** Python's zipfile checks every CRC and returns each entry's name and the SHA-256 of its bytes. */
function unzip(zip: Buffer): { name: string; sha256: string }[] {
  const script = `import hashlib, io, json, sys, zipfile
z = zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))
assert z.testzip() is None
print(json.dumps([{"name": i.filename, "sha256": hashlib.sha256(z.read(i)).hexdigest()} for i in z.infolist()]))`;
  return JSON.parse(execFileSync("python3", ["-I", "-c", script], { input: zip, encoding: "utf8" }));
}

async function releasedToClient(page: Page, browser: Browser, title = `Zip ${Date.now()}`) {
  const { sharePath, projectUrl, projectId } = await engineerShares(page, title);
  await page.goto(`${projectUrl}/delivery`);
  const picker = page.getByTestId("extra-files").getByLabel("choose files");
  // Enabled once the page has hydrated: a file set before that never reached the list (#787).
  await expect(picker).toBeEnabled();
  await picker.setInputFiles([PDF]);
  await expect(page.getByTestId("extra-files").getByTestId("file-hashes")).toContainText(sha(PDF.buffer), { timeout: 30_000 });
  await page.getByRole("radio", { name: /Free download/ }).check();
  await page.getByRole("button", { name: /^Release (files|to )/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Delivery" })).toBeVisible();
  const { ctx, page: client } = await clientPage(browser);
  const zipName = `${adminSql(`select title from public.projects where id = '${projectId}'`)}.zip`;
  return { ctx, client, sharePath, projectId, projectUrl, zipName };
}

const expected = [
  { name: CLIENT_MIX.name, sha256: sha(CLIENT_MIX.buffer) },
  { name: PDF.name, sha256: sha(PDF.buffer) },
];
const logged = (projectId: string) => adminSql(`select count(*) from public.delivery_downloads where project_id = '${projectId}'`);

test("Download all saves one zip of every released file through the browser's downloads (#384)", async ({ page, browser }) => {
  test.slow(); // an upload, a release and a second session
  const { ctx, client, sharePath, projectId, projectUrl, zipName } = await releasedToClient(page, browser);
  await client.addInitScript(() => delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(files(client)).toContainText("One zip, saved straight to your computer.");

  const saved = client.waitForEvent("download");
  await files(client).getByRole("button", { name: /^Download all \(/ }).click();
  const zip = await saved;
  expect(zip.suggestedFilename()).toBe(zipName);
  await expect(files(client).getByRole("status")).toHaveText(new RegExp(`Saved ${zipName.replace(".", "\\.")}, 2 files, `));
  expect(unzip(await readFile((await zip.path())!))).toEqual(expected);
  // Each file's link came from the per-file route, so each is in the log, marked as one zip (mockup 384-log-A).
  expect(logged(projectId)).toBe("2");
  expect(adminSql(`select count(distinct zip_id) || ' ' || count(zip_id) from public.delivery_downloads where project_id = '${projectId}'`)).toBe("1 2");
  // The studio's log shows the zip as one entry (#384, mockup 384-log-A).
  await page.goto(`${projectUrl}/delivery`);
  await expect(page.getByTestId("downloads")).toHaveText("2 of 2 files taken · 1 zip");
  await expect(page.getByTestId("download-file").first()).toContainText("1 zip");
  await page.getByTestId("every-download").locator("summary").click();
  await expect(page.getByTestId("zip-row")).toHaveText("All 2 files as a zip");
  await expect(page.getByTestId("download-row")).toHaveCount(1);
  await ctx.close();
});

test("Download all writes the zip to the file picked in the Save dialog, and Cancel stops it (#384)", async ({ page, browser }) => {
  test.slow();
  const { ctx, client, sharePath, zipName } = await releasedToClient(page, browser);
  // A stand-in for the Save dialog's file: it records the suggested name and every chunk written, and holds the first
  // write when asked, so Cancel can be pressed mid-zip.
  await client.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__zip = { name: null, parts: [] as number[][], closed: false, aborted: false };
    w.showSaveFilePicker = async ({ suggestedName }: { suggestedName: string }) => {
      const z = w.__zip as { name: string | null; parts: number[][]; closed: boolean; aborted: boolean };
      z.name = suggestedName;
      z.parts = [];
      z.closed = z.aborted = false;
      return {
        createWritable: async () =>
          new WritableStream<Uint8Array>({
            async write(c) {
              while (w.__hold) await new Promise((r) => setTimeout(r, 50));
              z.parts.push(Array.from(c));
            },
            close() {
              z.closed = true;
            },
            abort() {
              z.aborted = true;
            },
          }),
      };
    };
  });
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  const button = files(client).getByRole("button", { name: /^Download all \(/ });

  // Cancel mid-zip: the picked file is thrown away and the card goes back to the button, with nothing to say.
  await client.evaluate(() => ((window as unknown as Record<string, unknown>).__hold = true));
  await button.click();
  await expect(files(client).getByTestId("download-all-progress")).toContainText(`Saving ${zipName}`);
  await expect(files(client).getByRole("button", { name: `Download ${PDF.name}` })).toBeDisabled();
  await files(client).getByRole("button", { name: "Cancel" }).click();
  await client.evaluate(() => ((window as unknown as Record<string, unknown>).__hold = false));
  await expect(button).toBeVisible();
  expect(await client.evaluate(() => (window as unknown as { __zip: { aborted: boolean; closed: boolean } }).__zip)).toMatchObject({
    aborted: true,
    closed: false,
  });

  await button.click();
  await expect(files(client).getByRole("status")).toHaveText(new RegExp(`Saved ${zipName.replace(".", "\\.")}, 2 files, `));
  const z = await client.evaluate(() => (window as unknown as { __zip: { name: string; parts: number[][]; closed: boolean } }).__zip);
  expect(z.name).toBe(zipName);
  expect(z.closed).toBe(true);
  expect(unzip(Buffer.from(z.parts.flat()))).toEqual(expected);
  await ctx.close();
});

test("a phone gets no Download all: one file at a time (#384, ADR 0025)", async ({ page, browser }) => {
  test.slow();
  const { ctx, client, sharePath } = await releasedToClient(page, browser);
  await client.setViewportSize({ width: 390, height: 844 });
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(files(client).getByRole("button", { name: `Download ${PDF.name}` })).toBeVisible();
  await expect(files(client).getByRole("button", { name: /^Download all/ })).toBeHidden();
  await ctx.close();
});
