import { expect, test, type Locator, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { createProjectLink, clientPage } from "./share";
import { outputRms, sineWav } from "./loudness-helpers";
import { newProject, TRACK_URL } from "./projects";
import { DEV } from "./users";
import { adminSetClientAccess } from "./tamper";
import { heard } from "./heard";

// The listen page on a phone (#105, mockup 105-b): runs in the "phone" project (iPhone 13 profile, in Chromium). Our
// own transport replaces the browser's audio bar; the card fits the screen; touch targets are a finger's size.

const version = (page: Page) => page.getByRole("region", { name: "Mix" });
const playButton = (page: Page) => page.getByTestId("play-pause");
/** What's audible: the <audio>, or the decoded play-through once a track has handed over to it (#658). */
const audioState = heard;

async function addTrack(page: Page, projectPath: string, title: string, dbfs = -6) {
  await page.goto(`${projectPath}/tracks/new`);
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Mix").setInputFiles({ name: `${title}.wav`, mimeType: "audio/wav", buffer: sineWav(6, dbfs) });
  await page.getByRole("button", { name: "Add track and upload" }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 30_000 });
}

/** On a phone the Upload button is the ⋯ menu's first item (mockup 105-b). */
async function uploadFromMenu(page: Page, title: string, n: number, dbfs: number) {
  await expect(page.getByRole("button", { name: `Upload v${n} of ${title}` })).toBeHidden();
  await page.getByRole("button", { name: `Actions for ${title}` }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: `Upload v${n}…` }).click();
  await (await chooser).setFiles({ name: `v${n}.wav`, mimeType: "audio/wav", buffer: sineWav(6, dbfs) });
  await expect(page.getByRole("button", { name: `Actions for ${title}` })).toBeVisible({ timeout: 30_000 });
  await expect(version(page).getByRole("button", { name: /^Mix version/ })).toContainText(`v${n}`, { timeout: 30_000 });
}

/** Nothing in the player sticks out of its card, and the page doesn't scroll sideways. */
async function expectFits(page: Page) {
  const out = await version(page).evaluate((card) => {
    const edge = card.getBoundingClientRect().right;
    return [...card.querySelectorAll("*")]
      .filter((e) => e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().right > edge + 0.5)
      .map((e) => e.outerHTML.slice(0, 80));
  });
  expect(out).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);
}

async function height(l: Locator) {
  return (await l.boundingBox())!.height;
}

test("a client's album on a phone: one-row transport, tap to play and seek, Next keeps playing, targets a finger's size", async ({ page, browser }) => {
  test.slow(); // three uploads
  const stamp = Date.now();
  await signIn(page, DEV);
  const projectPath = await newProject(page, `Phone ${stamp}`, { artist: "The Testers" });
  await addTrack(page, projectPath, `Headlights ${stamp}`, -9);
  // Two versions on the first track, so Match loudness shows beside the transport.
  await uploadFromMenu(page, `Headlights ${stamp}`, 2, -2); // still a single: its Upload is in the player's ⋯
  await addTrack(page, projectPath, `Overpass ${stamp}`);
  await page.goto(projectPath);
  const { sharePath, projectId } = await createProjectLink(page);
  await adminSetClientAccess(projectId, "open"); // the client's Download (#92) shows on Open only (#427)

  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/review\//);
  await expect(client.getByTestId("waveform")).toHaveAttribute("data-ready", "true");

  // No browser audio bar: the element has no controls, and our transport is there.
  expect(await client.locator("audio").evaluate((a: HTMLAudioElement) => a.controls)).toBe(false);
  await expect(client.getByTestId("transport")).toBeVisible();
  // The version's name shows once, in the picker (the name line is hidden on a phone).
  await expect(version(client).getByRole("button", { name: /^Mix version/ })).toContainText("v2");
  await expectFits(client);

  // Previous / Play / Next and Match on one row at 390 px; the time in the waveform's corner.
  const playBox = (await playButton(client).boundingBox())!;
  const matchBox = (await client.getByTestId("match-readout").boundingBox())!;
  expect(Math.abs(playBox.y + playBox.height / 2 - (matchBox.y + matchBox.height / 2))).toBeLessThan(2);
  await expect(client.getByRole("button", { name: "Previous track" })).toBeDisabled(); // the first track
  await expect(client.getByTestId("player-time").filter({ visible: true })).toHaveText("0:00 / 0:06");

  // Targets: Play 44 px; Next, Match and its readout 36; the review sheet's verdicts and the comment field 32.
  expect(await height(playButton(client))).toBe(44);
  expect(await height(client.getByTestId("next-track"))).toBe(36);
  expect(await height(client.getByTestId("match-loudness"))).toBe(36);
  expect(await height(client.getByTestId("match-readout"))).toBe(36);
  // Download (#92): an icon button on the head row, beside the picker (#226 B), finger-sized, still named Download.
  const download = version(client).getByTestId("download");
  await expect(download).toBeVisible();
  await expect(download).toHaveAccessibleName("Download");
  expect(await download.boundingBox()).toMatchObject({ width: 36, height: 36 });
  const picker = (await version(client).getByRole("button", { name: /^Mix version/ }).boundingBox())!;
  const dl = (await download.boundingBox())!;
  expect(Math.abs(picker.y + picker.height / 2 - (dl.y + dl.height / 2))).toBeLessThan(2);
  expect(await height(client.getByLabel("Comment", { exact: true }))).toBeGreaterThanOrEqual(32);
  for (const b of await client.getByRole("group", { name: /^Your review of / }).getByRole("button").all()) {
    expect(await height(b)).toBeGreaterThanOrEqual(32);
  }

  // Tap Play, then tap 60% along the waveform: it seeks there and keeps playing.
  await playButton(client).tap();
  await expect.poll(async () => (await audioState(client)).paused).toBe(false);
  await expect(playButton(client)).toHaveAccessibleName(/^Pause v2, /);
  const wave = (await client.getByTestId("waveform").boundingBox())!;
  await client.touchscreen.tap(wave.x + wave.width * 0.6, wave.y + wave.height / 2);
  await expect.poll(async () => (await audioState(client)).t).toBeGreaterThan(3.3);
  expect((await audioState(client)).paused).toBe(false);

  // Next while playing: the next track opens and plays (the gesture carries over, where the browser allows it).
  await client.getByTestId("next-track").tap();
  await expect(client.getByRole("heading", { name: new RegExp(`Overpass ${stamp}`) })).toBeVisible();
  await expect.poll(async () => (await audioState(client)).paused, { timeout: 10_000 }).toBe(false);
  await expect(client.getByRole("button", { name: "Next track" })).toBeDisabled(); // the last track
  await expect(client.getByTestId("prev-track")).toHaveAccessibleName(`Previous track: Headlights ${stamp}`);
  // One version (#405): no picker, so the head's label names it once, with Download beside it; no blank row.
  const label = (await version(client).getByTestId("version-label").boundingBox())!;
  const oneDownload = (await version(client).getByTestId("download").boundingBox())!;
  expect(Math.abs(label.y + label.height / 2 - (oneDownload.y + oneDownload.height / 2))).toBeLessThan(2);
  await expect(version(client).getByTestId("version-label")).toContainText("v1");
  await expectFits(client);

  // The lock screen's names (Media Session): track, artist, project.
  expect(
    await client.evaluate(() => {
      const m = navigator.mediaSession.metadata;
      return m && { title: m.title, artist: m.artist, album: m.album };
    }),
  ).toEqual({ title: `Overpass ${stamp}`, artist: "The Testers", album: `Phone ${stamp}` });

  // Back to the first track from the sheet, while playing (#626): like Next, it opens and plays on, and the page stays
  // where the sheet is.
  const first = client.getByRole("table", { name: "Tracks" }).getByRole("link", { name: `Headlights ${stamp}` });
  await first.scrollIntoViewIfNeeded();
  const scrolled = await client.evaluate(() => window.scrollY);
  expect(scrolled).toBeGreaterThan(0);
  await first.tap();
  await expect(client.getByRole("heading", { name: new RegExp(`Headlights ${stamp}`) })).toBeVisible();
  await expect.poll(async () => (await audioState(client)).paused, { timeout: 10_000 }).toBe(false);
  expect(Math.abs((await client.evaluate(() => window.scrollY)) - scrolled)).toBeLessThan(50);

  // Pause from the transport.
  await playButton(client).tap();
  await expect.poll(async () => (await audioState(client)).paused).toBe(true);

  // At 320 px nothing sticks out either (Match drops to its own line there), on the track with Match.
  await client.setViewportSize({ width: 320, height: 640 });
  await expect(client.getByTestId("match-readout")).toBeVisible();
  await expectFits(client);
  await ctx.close();
});

test("the studio's single on a phone: picker and ⋯ share the top row, Upload is in the menu", async ({ page }) => {
  const stamp = Date.now();
  await signIn(page, DEV);
  const projectPath = await newProject(page, `Phone single ${stamp}`);
  const title = `Northbound ${stamp}`;
  await addTrack(page, projectPath, title, -9);
  await uploadFromMenu(page, title, 2, -2);
  const picker = version(page).getByRole("button", { name: /^Mix version/ });
  const menu = page.getByRole("button", { name: `Actions for ${title}` });
  const [p, m] = [(await picker.boundingBox())!, (await menu.boundingBox())!];
  expect(Math.abs(p.y + p.height / 2 - (m.y + m.height / 2))).toBeLessThan(2); // one row
  // The single has no Previous / Next; Play is there.
  await expect(page.getByRole("button", { name: "Previous track" })).toHaveCount(0);
  await expect(playButton(page)).toBeVisible();
  await expectFits(page);

  // A volume saved in a wider view (here muted) doesn't apply on a phone, where there's no control to undo it.
  await page.evaluate(() => localStorage.setItem("mixdown:volume", "0"));
  await page.reload();
  await expect(page.getByRole("slider", { name: "Volume" })).toBeHidden();
  await playButton(page).tap();
  await expect.poll(() => page.locator("audio").evaluate((a: HTMLAudioElement) => !a.paused)).toBe(true);
  // Two versions: the tap routes it through loudness matching's Web Audio, whose output isn't silence.
  await expect.poll(() => outputRms(page)).toBeGreaterThan(0.01);
  await page.evaluate(() => localStorage.removeItem("mixdown:volume"));
});
