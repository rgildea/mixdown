import { expect, test, type Page } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { signIn } from "./mailpit";
import { adminMixSha256, isCreateUploadUrl, isFinishUpload, tamperAction } from "./tamper";
import { wavHeader } from "./share";
import { DEV } from "./users";
import { openAddTrack } from "./projects";

// SHA-256 of each upload (#170). The browser hashes the file before the upload, the hash is signed into the upload URL,
// storage checks the bytes against it, and the saved hash is storage's. It must equal the file's own SHA-256, computed
// here by Node from the same bytes, for a new song (v1) and a new version (v2).
const SONG_URL = /\/songs\/([0-9a-f-]{36})$/;
const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

/** 16-bit stereo 44.1 kHz noise: random bytes, so every file (and so every hash) differs. */
function noiseWav(seconds: number): Buffer {
  const data = randomBytes(44100 * 4 * seconds);
  return Buffer.concat([wavHeader(data.length, 2, 44100, 16), data]);
}

async function submit(page: Page, file: { name: string; mimeType: string; buffer: Buffer }) {
  await signIn(page, DEV);
  await openAddTrack(page);
  await page.getByLabel("Title").fill(`Hash ${Date.now()}`);
  await page.getByLabel("Mix").setInputFiles(file);
  await page.getByRole("button", { name: "Add track and upload" }).click();
}

async function newSong(page: Page, file: { name: string; mimeType: string; buffer: Buffer }) {
  await submit(page, file);
  await expect(page).toHaveURL(SONG_URL, { timeout: 30_000 });
  return SONG_URL.exec(page.url())![1];
}

test("a new song's v1 and its v2 store the SHA-256 of their own files", async ({ page }) => {
  const v1 = noiseWav(3);
  const songId = await newSong(page, { name: "v1.wav", mimeType: "audio/wav", buffer: v1 });

  const v2 = noiseWav(4);
  const panel = page.getByRole("region", { name: "Upload new version" });
  await panel.getByLabel("Mix for v2").setInputFiles({ name: "v2.wav", mimeType: "audio/wav", buffer: v2 });
  await panel.getByRole("button", { name: "Upload v2" }).click();
  await expect(panel.getByRole("button", { name: "Upload v3" })).toBeVisible({ timeout: 30_000 });

  expect(await adminMixSha256(songId)).toEqual([
    { version_number: 1, sha256: sha256(v1) },
    { version_number: 2, sha256: sha256(v2) },
  ]);
});

test("an MP3 (hashed as bytes, not decoded audio) stores its file's SHA-256", async ({ page }) => {
  const mp3 = readFileSync(path.join(__dirname, "fixtures", "tone-5s.mp3"));
  const songId = await newSong(page, { name: "tone.mp3", mimeType: "audio/mpeg", buffer: mp3 });
  expect(await adminMixSha256(songId)).toEqual([{ version_number: 1, sha256: sha256(mp3) }]);
});

const wav = () => ({ name: "tampered.wav", mimeType: "audio/wav", buffer: noiseWav(2) });

test("createUploadUrl refuses a malformed SHA-256", async ({ page }) => {
  // Uppercase: a real hash in the wrong form.
  await tamperAction(page, isCreateUploadUrl, (a) => ({ ...a, sha256: (a.sha256 as string).toUpperCase() }));
  await submit(page, wav());
  await expect(page.getByText("Invalid upload.")).toBeVisible();
});

test("storage refuses bytes that don't match the signed SHA-256", async ({ page }) => {
  // Same size and type, one byte changed: only the checksum can catch it. Also what a re-used URL would hit.
  await page.route("http://127.0.0.1:55340/**", (route) => {
    const body = route.request().postDataBuffer();
    if (route.request().method() !== "PUT" || !body) return route.fallback();
    const changed = Buffer.from(body);
    changed[changed.length - 1] ^= 0xff;
    return route.continue({ postData: changed });
  });
  await submit(page, wav());
  await expect(page.getByText("The upload failed. Check your connection.")).toBeVisible();
});

test("finishUpload refuses a SHA-256 other than the one storage computed", async ({ page }) => {
  await tamperAction(page, isFinishUpload, (a) => ({ ...a, sha256: "0".repeat(64) }));
  await submit(page, wav());
  await expect(page.getByText("The uploaded file doesn't match. Choose the file again.")).toBeVisible();
});
