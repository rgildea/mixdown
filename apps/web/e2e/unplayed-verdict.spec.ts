import { expect, test, type Locator, type Page } from "@playwright/test";
import { addTrack, newProject } from "./projects";
import { heard, heardPlaying } from "./heard";
import { postAs, reviewAs, sharedAlbum } from "./returning-client";
import { clientPage, createProjectLink, wav } from "./share";
import { signIn } from "./mailpit";
import { adminSql, sessionUserId } from "./tamper";
import { DEV } from "./users";

// A verdict on a version its client never played (#956, ADR 0033 point 9). What each verdict keeps, and that a client is
// never told: unplayed_verdicts.test.sql. The words for several clients: unit/review-rules.spec.ts.

test.describe.configure({ mode: "parallel" });

const row = (page: Page, title: string) => page.getByRole("table", { name: "Tracks" }).getByRole("row", { name: title, exact: true });
const caution = (within: Page | Locator) => within.getByTestId("unplayed-line");

async function approve(client: Page, title: string) {
  await client.getByRole("group", { name: `Your review of ${title}` }).getByRole("button", { name: "Approve", exact: true }).click();
  const bar = client.getByRole("region", { name: "Your review", exact: true });
  await bar.getByRole("button", { name: "Submit review" }).click();
  const dialog = client.getByRole("dialog", { name: "Send your review?" });
  await dialog.getByLabel("Your name").fill("J.M.");
  await dialog.getByRole("button", { name: "Send review" }).click();
  await expect(bar.getByText("Review sent")).toBeVisible();
}

test("a verdict without a play cautions the studio, on the project and on its approval record only", async ({ page, browser }) => {
  const { projectId, tracks, titles, ctx, client } = await sharedAlbum(page, browser);
  await approve(client, titles[0]);
  await postAs(client, "J.M.", tracks[1], "Snare is loud");
  await reviewAs(client, projectId, { [tracks[1]]: "request_changes" });
  // The third track they did play.
  adminSql(`insert into public.version_plays (version_id, user_id, heard_ms)
    select current_version_id, '${await sessionUserId(ctx)}', 1000 from public.tracks where id = '${tracks[2]}'`);
  await reviewAs(client, projectId, { [tracks[2]]: "approve" });

  await page.goto(`/projects/${projectId}`);
  await expect(caution(row(page, titles[0]))).toHaveText("Approved, but no play of v1 is recorded. Check with J.M.");
  await expect(row(page, titles[0])).not.toContainText("Not played"); // said once
  await expect(caution(row(page, titles[1]))).toHaveText("Asked for changes, but no play of v1 is recorded. Check with J.M.");
  await expect(row(page, titles[2])).toContainText("Partly played by J.M.");
  await expect(caution(page)).toHaveCount(2);

  // Heard afterwards: the caution is about the verdict, so it stays.
  adminSql(`insert into public.version_plays (version_id, user_id, heard_ms)
    select current_version_id, '${await sessionUserId(ctx)}', 1000 from public.tracks where id = '${tracks[0]}'`);
  await page.reload();
  await expect(row(page, titles[0])).toContainText("Partly played by J.M.");
  await caution(row(page, titles[0])).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}/record#track-${tracks[0]}$`));
  const note = "No play of v1 was recorded before this. Check with J.M.";
  const entry = (title: string) => page.getByRole("region", { name: title, exact: true }).getByTestId("record-entry");
  await expect(entry(titles[0])).toContainText(note);
  await expect(entry(titles[1])).toContainText(note);
  await expect(entry(titles[2])).not.toContainText("No play");
  // The print goes to clients.
  await page.emulateMedia({ media: "print" });
  await expect(page.getByText(`${titles[0]}: approval record`)).toBeVisible();
  await expect(page.getByText(note).filter({ visible: true })).toHaveCount(0);

  // Not on the client's copy, for the client or for the studio looking at it.
  await page.emulateMedia({ media: null });
  for (const p of [client, page]) {
    await p.goto(`/review/${projectId}/record`);
    await expect(p.getByTestId("record-entry")).toHaveCount(3);
    await expect(p.getByText("No play")).toHaveCount(0);
  }
  await ctx.close();
});

test("a review sent while the mix still plays counts what was just heard", async ({ page, browser }) => {
  const title = `Still playing ${Date.now()}`;
  await signIn(page, DEV);
  await newProject(page, title);
  await addTrack(page, title, { name: `${title}.wav`, mimeType: "audio/wav", buffer: wav(30) });
  const { projectUrl, sharePath } = await createProjectLink(page);

  const { ctx, page: client } = await clientPage(browser);
  // A slow save: the review waits for it.
  await client.route(/\/api\/versions\/[^/]+\/played$/, async (route) => {
    await new Promise((r) => setTimeout(r, 1000));
    await route.continue();
  });
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await client.getByTestId("play-pause").click();
  await expect.poll(async () => (await heard(client)).t, { intervals: [50] }).toBeGreaterThan(0.5);
  await approve(client, title);
  expect(await heardPlaying(client)).toBe(true);

  await page.goto(projectUrl);
  await expect(page.getByText("1 track · Partly played by")).toBeVisible();
  await expect(caution(page)).toHaveCount(0);
  await ctx.close();
});
