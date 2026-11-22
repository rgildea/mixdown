import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { adminAddVersion, tamperAction, isFinishUpload } from "./tamper";

// Uploading v2, v3… of a song (#113). The latest version plays on the song page and the share link.
const DEV = "dev@example.test";
const SONG_URL = /\/songs\/([0-9a-f-]{36})$/;

function wav(seconds: number): Buffer {
  const data = 44100 * 4 * seconds;
  const b = Buffer.alloc(44 + data);
  b.write("RIFF", 0); b.writeUInt32LE(36 + data, 4); b.write("WAVE", 8);
  b.write("fmt ", 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(44100, 24); b.writeUInt32LE(44100 * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(data, 40);
  return b;
}

/** Signs in, creates a song with a 4-second v1, and returns its id. */
async function songWithV1(page: Page, title = `Versions ${Date.now()}`) {
  await signIn(page, DEV);
  await page.goto("/songs/new");
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Mix").setInputFiles({ name: "first mix.wav", mimeType: "audio/wav", buffer: wav(4) });
  await page.getByRole("button", { name: "Create song and upload" }).click();
  await expect(page).toHaveURL(SONG_URL, { timeout: 30_000 });
  return SONG_URL.exec(page.url())![1];
}

const mixRegion = (page: Page) => page.getByRole("region", { name: "Mix" });
const versionPanel = (page: Page) => page.getByRole("region", { name: "Upload new version" });

async function uploadVersion(page: Page, n: number, name: string, seconds: number) {
  await versionPanel(page).getByLabel(`Mix for v${n}`).setInputFiles({ name, mimeType: "audio/wav", buffer: wav(seconds) });
  await versionPanel(page).getByRole("button", { name: `Upload v${n}` }).click();
}

const duration = (page: Page) => page.locator("audio").evaluate((a: HTMLAudioElement) => a.duration);

test("upload v1, then v2: the song page and the share link play v2", async ({ page, browser }) => {
  await songWithV1(page);
  await expect(mixRegion(page)).toContainText("first mix.wav");
  await expect(mixRegion(page)).toContainText("v1");

  await uploadVersion(page, 2, "second mix.wav", 7);
  await expect(versionPanel(page).getByText("Uploaded second mix.wav.")).toBeVisible({ timeout: 30_000 });
  await expect(mixRegion(page)).toContainText("second mix.wav");
  await expect(mixRegion(page)).toContainText("v2");
  await expect.poll(() => duration(page), { timeout: 15_000 }).toBeCloseTo(7, 0); // the player has the new file
  await expect(versionPanel(page).getByRole("button", { name: "Upload v3" })).toBeVisible();

  // A fresh load says the same (not just client state).
  await page.reload();
  await expect(mixRegion(page)).toContainText("second mix.wav");

  // The client, on the share link, hears v2 and sees no upload controls.
  const panel = page.getByRole("region", { name: "Share with client" });
  await panel.getByRole("button", { name: "Create share link" }).click();
  const sharePath = new URL(await panel.getByLabel("Share link").inputValue()).pathname;
  const ctx = await browser.newContext();
  const client = await ctx.newPage();
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/listen\//);
  await expect(mixRegion(client)).toContainText("second mix.wav");
  await expect(mixRegion(client)).toContainText("v2");
  await expect.poll(() => duration(client), { timeout: 15_000 }).toBeCloseTo(7, 0);
  await expect(client.getByText(/Upload/)).toHaveCount(0);
  await ctx.close();
});

test("comments stay with the version they were left on", async ({ page }) => {
  await songWithV1(page);
  await page.getByLabel("Comment", { exact: true }).fill("On v1");
  const name = page.getByLabel("Your name");
  if (await name.isVisible()) await name.fill("R.G."); // the dev user may have no profile name yet
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.getByText("On v1")).toBeVisible();

  await uploadVersion(page, 2, "second mix.wav", 3);
  await expect(mixRegion(page)).toContainText("v2", { timeout: 30_000 });
  await expect(page.getByText("On v1")).toHaveCount(0);
});

test("two uploads that claim the same number: the second is told, and Try again saves it as the next one", async ({ page }) => {
  const songId = await songWithV1(page);
  // Just before this upload finishes, another one saves v2.
  let raced = false;
  await page.route("**/*", async (route) => {
    const req = route.request();
    if (!raced && req.method() === "POST" && req.headers()["next-action"] && (req.postData() ?? "").includes('"key"')) {
      raced = true;
      await adminAddVersion(DEV, songId, 2);
    }
    return route.fallback();
  });
  await uploadVersion(page, 2, "mine.wav", 3);
  await expect(page.getByText("Another version of this song was saved as v2 at the same time.")).toBeVisible({ timeout: 30_000 });
  await expect(versionPanel(page).getByLabel("Mix for v3")).toBeVisible(); // the card shows the number it will get
  await versionPanel(page).getByRole("button", { name: "Try again" }).click();
  await expect(mixRegion(page)).toContainText("mine.wav", { timeout: 30_000 });
  await expect(mixRegion(page)).toContainText("v3");
});

test("finishUpload refuses a key that skips ahead of the song's next number", async ({ page }) => {
  await songWithV1(page);
  await tamperAction(page, isFinishUpload, (a) => ({ ...a, key: String(a.key).replace("/v2-", "/v9-") }));
  await uploadVersion(page, 2, "skip.wav", 1);
  await expect(versionPanel(page).getByText("Invalid upload.")).toBeVisible({ timeout: 30_000 });
  await expect(versionPanel(page).getByRole("button", { name: "Try again" })).toHaveCount(0); // not retryable
  await page.reload();
  await expect(mixRegion(page)).toContainText("first mix.wav");
});

test("a lost finish response for v2 can be retried without a v3", async ({ page }) => {
  await songWithV1(page);
  let loseOnce = true;
  await page.route("**/*", async (route) => {
    const req = route.request();
    if (loseOnce && req.method() === "POST" && req.headers()["next-action"] && (req.postData() ?? "").includes('"key"')) {
      loseOnce = false;
      await route.fetch(); // the server saves v2…
      return route.abort("connectionreset"); // …but the browser never hears back
    }
    return route.fallback();
  });
  await uploadVersion(page, 2, "retried.wav", 1);
  await expect(page.getByText("Couldn't reach the server.")).toBeVisible({ timeout: 30_000 });
  await versionPanel(page).getByRole("button", { name: "Try again" }).click(); // re-sends the finish, same key
  await expect(versionPanel(page).getByText("Uploaded retried.wav.")).toBeVisible({ timeout: 30_000 });
  await expect(mixRegion(page)).toContainText("retried.wav");
  await expect(mixRegion(page)).toContainText("v2");
  await expect(versionPanel(page).getByRole("button", { name: "Upload v3" })).toBeVisible(); // no v3 was saved
});
