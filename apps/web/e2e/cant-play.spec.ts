import { expect, test, type Browser, type Page } from "@playwright/test";
import { DeleteObjectCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { clientPage, engineerShares } from "./share";
import { trackIdOf } from "./projects";

// When a version can't play (#38, mockup 38-a): the message sits in the waveform well over faded bars, play and seek
// are off, and Try again shows only where a retry can help. Telling a missing file from a format the browser can't
// play needs the playback route's existence check (`?check=1`), since browsers report a 404 as an unsupported format.

const s3 = new S3Client({
  region: "us-east-1",
  endpoint: "http://127.0.0.1:55340",
  forcePathStyle: true,
  credentials: { accessKeyId: "mixdown-dev", secretAccessKey: "mixdown-dev-secret" },
});

/** Deletes a track's audio from storage (RustFS locally), as if it had been lost. */
async function deleteTrackAudio(trackId: string) {
  const keys: string[] = [];
  let token: string | undefined;
  do {
    const page = await s3.send(new ListObjectsV2Command({ Bucket: "mixdown-local", ContinuationToken: token }));
    for (const o of page.Contents ?? []) if (o.Key?.includes(`/${trackId}/`)) keys.push(o.Key);
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  expect(keys.length).toBeGreaterThan(0);
  for (const Key of keys) await s3.send(new DeleteObjectCommand({ Bucket: "mixdown-local", Key }));
}

const storage = /127\.0\.0\.1:55340\//;
const problemOf = (page: Page) => page.getByRole("region", { name: "Mix" }).getByTestId("playback-problem");

/** The client opens the share link and lands on the review page (the player may not be able to play). */
async function clientOpens(browser: Browser, sharePath: string, before?: (p: Page) => Promise<unknown>) {
  const { ctx, page } = await clientPage(browser);
  if (before) await before(page);
  await page.goto(sharePath);
  await page.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(page).toHaveURL(/\/review\//);
  return { ctx, client: page };
}

test("a version whose file is missing from storage tells the client who can fix it, and the studio how (#38)", async ({
  page,
  browser,
}) => {
  const { trackUrl, sharePath } = await engineerShares(page, `Missing ${Date.now()}`);
  await deleteTrackAudio(trackIdOf(trackUrl));

  const { ctx, client } = await clientOpens(browser, sharePath);
  const problem = problemOf(client);
  await expect(problem).toContainText("v1 can't be played right now.");
  await expect(problem).toContainText("Its file is missing. Ask the studio to upload it again; other versions still play.");
  await expect(problem.getByRole("button", { name: "Try again" })).toHaveCount(0); // a retry can't help
  await expect(client.getByTestId("player-controls")).toHaveAttribute("inert", "");
  // In the well, which keeps its height: the player doesn't move (#311).
  const well = await client.getByTestId("waveform").boundingBox();
  const box = await problem.boundingBox();
  expect(box?.height).toBeCloseTo(well!.height, 0);
  // Comments still work.
  await expect(client.getByLabel("Comment", { exact: true })).toBeEditable();
  await ctx.close();

  await page.reload();
  await expect(problemOf(page)).toContainText("v1's file is missing.");
  await expect(problemOf(page)).toContainText("Upload this mix again as a new version, then delete v1 in Manage versions.");
});

test("a WAV the browser fetches but can't open says the file may be damaged, with no Try again (#38)", async ({
  page,
  browser,
}) => {
  const { sharePath } = await engineerShares(page, `Damaged ${Date.now()}`);
  const { ctx, client } = await clientOpens(browser, sharePath, async (p) => {
    // Storage has the file and serves its bytes, but they aren't audio. Every browser plays WAV, so it's the file. (A
    // format that depends on the browser, such as AAC, is named instead: unit/playback-problem-rules.spec.ts.)
    await p.route(storage, (route) => route.fulfill({ status: 200, contentType: "audio/wav", body: Buffer.alloc(4096, 7) }));
  });
  const problem = problemOf(client);
  await expect(problem).toContainText("v1 can't be played right now.");
  await expect(problem).toContainText("Its file may be damaged. Ask the studio to upload it again; other versions still play.");
  await expect(problem.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await ctx.close();
});

test("a first load whose fresh URL can't be signed offers Try again, which plays without a reload (#38)", async ({
  page,
  browser,
}) => {
  const { sharePath } = await engineerShares(page, `Signing fails ${Date.now()}`);
  let navigations = 0;
  // Storage refuses the page's own URL (as if it expired), and signing a fresh one fails. Every request is refused, not
  // only the first: Chromium may ask for the same media URL twice on its own (#703), and a second one let through played.
  let expired = true;
  const { ctx, client } = await clientOpens(browser, sharePath, async (p) => {
    await p.route(storage, (route) => (expired ? route.fulfill({ status: 403, body: "expired" }) : route.continue()));
    await p.route("**/api/versions/*/playback*", (route) => route.fulfill({ status: 500, body: "{}" }));
  });
  client.on("framenavigated", (f) => f === client.mainFrame() && navigations++);
  const problem = problemOf(client);
  await expect(problem).toContainText("Couldn't load v1.");
  await expect(problem).toContainText("Check your connection, then try again.");

  // Signing works again, so Try again loads a fresh URL, which storage serves.
  await client.unroute("**/api/versions/*/playback*");
  expired = false;
  await problem.getByRole("button", { name: "Try again" }).click();
  await expect(problem).toHaveCount(0);
  await expect.poll(() => client.locator("audio").evaluate((a: HTMLAudioElement) => a.duration)).toBeCloseTo(6, 0);
  await expect(client.getByTestId("player-controls")).not.toHaveAttribute("inert", /.*/);
  expect(navigations).toBe(0);
  await ctx.close();
});
