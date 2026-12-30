import { expect, test, type Page } from "@playwright/test";
import { clientPage, engineerShares } from "./share";
import { adminAddTrack, adminAddVersion, adminSql } from "./tamper";
import { trackIdOf } from "./projects";
import { DEV } from "./users";

// Commenter avatars (#741). Every edge case of the letters and colours is in unit/avatar-rules.spec.ts; this proves the
// list, the pins, the studio and a client all show the same ones.

/** A client past Listen, who comments at `seconds`. */
async function clientComments(page: Page, sharePath: string, name: string, seconds: number, text: string) {
  await page.goto(sharePath);
  await page.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(page).toHaveURL(/\/review\//);
  await expect.poll(() => page.locator("audio").evaluate((a: HTMLAudioElement) => a.duration)).toBeCloseTo(6, 0);
  await page.locator("audio").evaluate((a: HTMLAudioElement, s) => (a.currentTime = s), seconds);
  await page.getByLabel("Comment", { exact: true }).focus();
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Comment", { exact: true }).fill(text);
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(avatar(page, text)).toBeVisible();
}

const list = (page: Page) => page.getByRole("region", { name: "Comments" });
const avatar = (page: Page, text: string) => list(page).getByRole("listitem").filter({ hasText: text }).getByTestId("comment-avatar").first();
const pin = (page: Page, text: string) => page.locator(`[data-testid=comment-pin][title*="${text}"]`);
const fill = (page: Page, text: string) => pin(page, text).locator("path").evaluate((p) => getComputedStyle(p).fill);

/** The comment's avatar and pin have these letters, and one colour. Its row isn't selected (a selected pin is `foreground`). */
async function expectMarks(page: Page, text: string, letters: string, color: number) {
  await expect(avatar(page, text)).toHaveText(letters);
  await expect(avatar(page, text)).toHaveAttribute("data-color", String(color));
  await expect(pin(page, text).locator("text")).toHaveText(letters);
  expect(await fill(page, text)).toBe(await avatar(page, text).evaluate((a) => getComputedStyle(a).backgroundColor));
}

test("each commenter has one letter and colour, in the list and on the pins, for the studio and the client", async ({ page, browser }) => {
  const { trackUrl, projectId, sharePath } = await engineerShares(page, `Avatars ${Date.now()}`);
  // The project's first commenter is on another track: avatars go by the project, so colour 1 is theirs.
  const other = await adminAddTrack(DEV, projectId, "Another track");
  await adminAddVersion(DEV, other, 1);
  adminSql(
    `insert into public.comments (track_id, version_id, at_ms, body, author_user_id, author_name)
     select t.id, v.id, 0, 'On another track', t.created_by, 'R.G.' from public.tracks t join public.versions v on v.track_id = t.id where t.id = '${other}'`,
  );
  // Theirs too, on this track: a range, whose bar takes their colour.
  adminSql(
    `insert into public.comments (track_id, version_id, at_ms, end_ms, body, author_user_id, author_name)
     select t.id, v.id, 2000, 3500, 'Ride this', t.created_by, 'R.G.' from public.tracks t join public.versions v on v.track_id = t.id where t.id = '${trackIdOf(trackUrl)}'`,
  );
  const jo = await clientPage(browser);
  await clientComments(jo.page, sharePath, "Jo", 1, "Vocal too loud");
  const jm = await clientPage(browser);
  await clientComments(jm.page, sharePath, "J.M.", 4, "Snare too quiet");

  // The same on the client's page, after a reload, and in the studio.
  await jo.page.reload();
  await page.goto(trackUrl);
  for (const p of [jo.page, page]) {
    await expect(p.getByTestId("comment-pin")).toHaveCount(3);
    await expectMarks(p, "Ride this", "R", 1);
    expect(await p.getByTestId("comment-range").evaluate((b) => getComputedStyle(b).backgroundColor)).toBe(await fill(p, "Ride this"));
    await expectMarks(p, "Vocal too loud", "J", 2);
    await expectMarks(p, "Snare too quiet", "JM", 3);
  }

  // A resolved pin goes grey and keeps its letters.
  const color = await fill(page, "Vocal too loud");
  await list(page).getByRole("listitem").filter({ hasText: "Vocal too loud" }).getByRole("button", { name: "Resolve", exact: true }).click();
  await expect(page.locator("[data-testid=comment-pin][data-resolved]")).toHaveCount(1);
  await expect(pin(page, "Vocal too loud").locator("text")).toHaveText("J");
  expect(await fill(page, "Vocal too loud")).not.toBe(color);
  await jo.ctx.close();
  await jm.ctx.close();
});
