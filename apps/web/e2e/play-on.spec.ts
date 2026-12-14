import { expect, test, type Page } from "@playwright/test";
import { clientPage, createProjectLink, wav } from "./share";
import { signIn } from "./mailpit";
import { DEV } from "./users";
import { newProject, TRACK_URL, trackIdOf } from "./projects";

// Play-on (#432 part 1, ADR 0029): one deck per project page, so a track change keeps the page's one <audio>, and at the
// end of a track the next one plays on, the page following it in place. Not while a comment is being written.

test.describe.configure({ mode: "parallel" });

/** Adds a track with a `seconds`-long mix to the project at `path`; lands on it. */
async function addTrack(page: Page, path: string, title: string, seconds: number) {
  await page.goto(`${path}/tracks/new`);
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Mix").setInputFiles({ name: `${title}.wav`, mimeType: "audio/wav", buffer: wav(seconds) });
  await page.getByRole("button", { name: "Add track and upload" }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 30_000 });
  return trackIdOf(page.url());
}

const audio = (page: Page) => page.locator("audio");
const playing = (page: Page) => audio(page).evaluate((a: HTMLAudioElement) => !a.paused && !a.ended);
/** Tags the page's <audio>: still tagged later means it's the same element, so the audio never stopped for a reload. */
const tag = (page: Page) => audio(page).evaluate((a) => ((a as HTMLAudioElement & { __probe?: number }).__probe = 1));
const tagged = (page: Page) => audio(page).evaluate((a) => (a as HTMLAudioElement & { __probe?: number }).__probe === 1);
/** Jumps to just before the end of the track that plays. */
const nearEnd = (page: Page) =>
  expect
    .poll(() => audio(page).evaluate((a: HTMLAudioElement) => (Number.isFinite(a.duration) ? ((a.currentTime = a.duration - 0.4), true) : false)))
    .toBe(true);

test("an album plays on to the next track in place, stops at the last, and stops at the end for a comment being written", async ({ page }) => {
  const stamp = Date.now();
  await signIn(page, DEV);
  const path = await newProject(page, `Play on ${stamp}`);
  const a = `Alpha ${stamp}`, b = `Bravo ${stamp}`, c = `Charlie ${stamp}`;
  const trackA = await addTrack(page, path, a, 3);
  const trackB = await addTrack(page, path, b, 3);
  const trackC = await addTrack(page, path, c, 3);

  // Next while paused: the track changes in place, the same <audio>, and nothing starts.
  await page.goto(`${path}?track=${trackA}`);
  await tag(page);
  await page.getByTestId("next-track").click();
  await expect(page).toHaveURL(`${path}?track=${trackB}`);
  await expect(page.getByText("Track 2 of 3")).toBeVisible();
  await expect(audio(page)).toHaveCount(1);
  expect(await tagged(page)).toBe(true);
  expect(await playing(page)).toBe(false);

  // Play B to its end: C plays on, and the page follows it (title, the sheet's row, the URL), on the same element.
  await page.getByTestId("play-pause").click();
  await expect.poll(() => playing(page)).toBe(true);
  await nearEnd(page);
  await expect(page).toHaveURL(`${path}?track=${trackC}`, { timeout: 10_000 });
  await expect(page.getByText("Track 3 of 3")).toBeVisible();
  await expect(page.getByRole("table", { name: "Tracks" }).getByRole("row", { name: c, exact: true })).toHaveAttribute("aria-current", "true");
  await expect.poll(() => playing(page), { timeout: 10_000 }).toBe(true);
  expect(await tagged(page)).toBe(true);
  await expect(page.getByTestId("play-pause")).toHaveAccessibleName(/^Pause /);

  // The last track stops at its end.
  await nearEnd(page);
  await expect.poll(() => audio(page).evaluate((el: HTMLAudioElement) => el.ended), { timeout: 10_000 }).toBe(true);
  await expect(page).toHaveURL(`${path}?track=${trackC}`);

  // A comment being written on A: play stops at A's end and says why; Play goes on with B.
  await page.getByTestId("prev-track").click();
  await expect(page).toHaveURL(`${path}?track=${trackB}`);
  await page.getByTestId("prev-track").click();
  await expect(page).toHaveURL(`${path}?track=${trackA}`);
  await page.getByTestId("play-pause").click();
  await expect.poll(() => playing(page)).toBe(true);
  const box = page.getByLabel("Comment", { exact: true });
  await box.fill("Ring out a bar longer?");
  await nearEnd(page);
  const line = page.getByTestId("stopped-for-comment");
  await expect(line).toHaveText(`Stopped at the end while you write. Once it's posted, Play goes on with 02 ${b}.`, { timeout: 10_000 });
  await expect(page).toHaveURL(`${path}?track=${trackA}`);
  expect(await playing(page)).toBe(false);
  // With text in the comment, Play replays A: the unsent comment stays.
  await page.getByTestId("play-pause").click();
  await expect.poll(() => playing(page)).toBe(true);
  await expect(page).toHaveURL(`${path}?track=${trackA}`);
  await expect(box).toHaveValue("Ring out a bar longer?");
  await nearEnd(page);
  await expect(line).toBeVisible({ timeout: 10_000 });
  // Cleared (or posted), Play goes on with B.
  await box.fill("");
  await expect(line).toHaveText(`Stopped at the end while you write. Play goes on with 02 ${b}.`);
  await page.getByTestId("play-pause").click();
  await expect(page).toHaveURL(`${path}?track=${trackB}`);
  await expect.poll(() => playing(page), { timeout: 10_000 }).toBe(true);
  await expect(page.getByTestId("stopped-for-comment")).toHaveCount(0);
});

test("the client's album plays on too", async ({ page, browser }) => {
  const stamp = Date.now();
  await signIn(page, DEV);
  const path = await newProject(page, `Client play on ${stamp}`);
  await addTrack(page, path, `One ${stamp}`, 3);
  const two = await addTrack(page, path, `Two ${stamp}`, 3);
  const { sharePath } = await createProjectLink(page);

  const client = await clientPage(browser);
  await client.page.goto(sharePath);
  await client.page.getByRole("button", { name: "Listen" }).click();
  await expect(client.page.getByText("Track 1 of 2")).toBeVisible();
  await tag(client.page);
  await client.page.getByTestId("play-pause").click();
  await expect.poll(() => playing(client.page)).toBe(true);
  await nearEnd(client.page);
  await expect(client.page).toHaveURL(new RegExp(`\\?track=${two}$`), { timeout: 10_000 });
  await expect(client.page.getByText("Track 2 of 2")).toBeVisible();
  await expect.poll(() => playing(client.page), { timeout: 10_000 }).toBe(true);
  expect(await tagged(client.page)).toBe(true);
  await client.ctx.close();
});

test("a next track that can't be signed at the join says so on its page, and Try again starts it from 0:00", async ({ page }) => {
  const stamp = Date.now();
  await signIn(page, DEV);
  const path = await newProject(page, `Play on unsigned ${stamp}`);
  const trackA = await addTrack(page, path, `Long ${stamp}`, 4);
  const trackB = await addTrack(page, path, `Short ${stamp}`, 2);
  // Every fresh URL fails: the one signed ahead and the one at the join.
  await page.route("**/api/versions/*/playback**", (route) => route.fulfill({ status: 500, body: "{}" }));
  await page.goto(`${path}?track=${trackA}`);
  await page.getByTestId("play-pause").click();
  await expect.poll(() => playing(page)).toBe(true);
  await nearEnd(page);
  await expect(page).toHaveURL(`${path}?track=${trackB}`, { timeout: 10_000 });
  const problem = page.getByRole("region", { name: "Mix" }).getByTestId("playback-problem");
  await expect(problem).toContainText("Couldn't load v1.");
  await page.unroute("**/api/versions/*/playback**");
  await problem.getByRole("button", { name: "Try again" }).click();
  await expect(problem).toHaveCount(0);
  await expect.poll(() => audio(page).evaluate((a: HTMLAudioElement) => a.duration), { timeout: 10_000 }).toBeCloseTo(2, 0);
  expect(await audio(page).evaluate((a: HTMLAudioElement) => a.currentTime)).toBeLessThan(0.5);
});
