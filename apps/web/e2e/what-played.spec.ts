import { expect, test, type Page } from "@playwright/test";
import { addTrack, newProject, trackIdOf, uploadNextVersion } from "./projects";
import { heard, heardPlaying } from "./heard";
import { clientPage, createProjectLink, wav } from "./share";
import { signIn } from "./mailpit";
import { adminSql, decodeSession, localAdmin, sessionUserId } from "./tamper";
import { DEV } from "./users";

// What a client played (#454, ADR 0033): counted in the client's player, shown on the studio's page. Who may write or read
// it, and closed or locked links: version_plays.test.sql. The words for every mix of people: unit/play-rules.spec.ts.

test.describe.configure({ mode: "parallel" });

const mix = (title: string, seconds: number) => ({ name: `${title}.wav`, mimeType: "audio/wav", buffer: wav(seconds) });
const isSave = (method: string, url: string) => method === "POST" && /\/api\/versions\/[^/]+\/played$/.test(url);
const button = (page: Page) => page.getByTestId("play-pause");

async function playUntil(page: Page, seconds: number) {
  if (!(await heardPlaying(page))) await button(page).click();
  await expect.poll(async () => (await heard(page)).t, { intervals: [50] }).toBeGreaterThan(seconds);
}

/** Pauses, and waits until what was heard is saved. */
async function pause(page: Page) {
  const saved = page.waitForResponse((r) => isSave(r.request().method(), r.url()));
  await button(page).click();
  expect((await saved).status()).toBe(204);
}

async function openAsClient(page: Page, sharePath: string) {
  await page.goto(sharePath);
  await page.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(page.getByText("The studio can see when this link was opened and what was played.")).toBeVisible();
}

/** Seconds heard, by track title and version ("One v1"), across the project's clients. */
const totals = (projectId: string): Record<string, number> =>
  JSON.parse(
    adminSql(`select coalesce(json_object_agg(t.title || ' v' || v.version_number, p.heard_ms / 1000.0), '{}')
      from public.version_plays p join public.versions v on v.id = p.version_id join public.tracks t on t.id = v.track_id
      where t.project_id = '${projectId}'`),
  );

test("a single says Not played, then Partly played, then Played, by whom", async ({ page, browser }) => {
  const title = `Heard ${Date.now()}`;
  await signIn(page, DEV);
  await newProject(page, title);
  await addTrack(page, title, mix(title, 6));
  await expect(page.getByText("1 track", { exact: false }).first()).not.toContainText("layed"); // nobody could have yet
  const { projectUrl, projectId, sharePath } = await createProjectLink(page);
  await page.goto(projectUrl);
  await expect(page.getByText("1 track · Not played")).toBeVisible();

  // The studio's own listen on the client's page isn't a play.
  const saves: string[] = [];
  page.on("request", (r) => isSave(r.method(), r.url()) && saves.push(r.url()));
  await page.goto(`/review/${projectId}`);
  await playUntil(page, 0.5);
  await button(page).click();
  await page.goto(projectUrl);
  await expect(page.getByText("1 track · Not played")).toBeVisible();
  expect(saves).toEqual([]);

  const { ctx, page: client } = await clientPage(browser);
  await openAsClient(client, sharePath);
  await playUntil(client, 0.5);
  await pause(client);
  await page.reload();
  await expect(page.getByText("1 track · Partly played by a guest")).toBeVisible();

  // Left without a pause: the page going away saves it. By now they have typed their name.
  await playUntil(client, 4);
  await client.goto("/terms");
  adminSql(`update auth.users set raw_user_meta_data = raw_user_meta_data || '{"display_name": "J.M."}' where id = '${await sessionUserId(ctx)}'`);
  await expect.poll(() => Object.values(totals(projectId))[0]).toBeGreaterThan(3);
  await page.reload();
  await expect(page.getByText("1 track · Played by J.M.")).toBeVisible();

  // Tamper: with the client's own session, the raw API shows no plays.
  const { url, anon } = localAdmin();
  const token = decodeSession(await ctx.cookies())!.access_token;
  const read = await fetch(`${url}/rest/v1/version_plays?select=*`, { headers: { apikey: anon, Authorization: `Bearer ${token}` } });
  expect(read.status).toBe(200);
  expect(await read.json()).toEqual([]);
  await ctx.close();
});

test("time counts for the version that was sounding, through a version switch and an album join", async ({ page, browser }) => {
  const stamp = Date.now();
  await signIn(page, DEV);
  const path = await newProject(page, `Sounding ${stamp}`);
  await addTrack(page, "One", mix("One", 6));
  await uploadNextVersion(page, 2, mix("One again", 6));
  await expect(page.getByRole("button", { name: /Mix version: v2/ })).toBeVisible({ timeout: 30_000 });
  const one = trackIdOf(page.url());
  await page.goto(path);
  await addTrack(page, "Two", mix("Two", 6));
  const { projectUrl, projectId, sharePath } = await createProjectLink(page);

  const { ctx, page: client } = await clientPage(browser);
  await openAsClient(client, sharePath);
  await playUntil(client, 1);
  const picker = client.getByRole("button", { name: /Mix version/ });
  await picker.click();
  await client.getByRole("option", { name: /^v1/ }).click();
  await playUntil(client, 3);
  await pause(client);
  // A second or more on v2, the rest of the 3 on v1: a switch keeps the time, so together they're the playhead's.
  const playhead = (await heard(client)).t;
  await expect.poll(() => Object.keys(totals(projectId)).sort()).toEqual(["One v1", "One v2"]);
  const switched = totals(projectId);
  expect(switched["One v2"]).toBeGreaterThan(0.7);
  expect(switched["One v1"]).toBeGreaterThan(0.7);
  expect(switched["One v1"] + switched["One v2"]).toBeGreaterThan(playhead - 0.6);
  expect(switched["One v1"] + switched["One v2"]).toBeLessThan(playhead + 0.3);

  // On through the end of track one into track two.
  await button(client).click();
  await expect(client.getByText("Track 2 of 2")).toBeVisible({ timeout: 15_000 });
  await playUntil(client, 1);
  await pause(client);
  const after = (await heard(client)).t;
  await expect.poll(() => totals(projectId)["Two v1"] ?? 0).toBeGreaterThan(after - 0.6);
  const joined = totals(projectId);
  expect(joined["Two v1"]).toBeLessThan(after + 0.3);
  expect(joined["One v1"]).toBeGreaterThan(switched["One v1"] + (6 - playhead) - 0.6);
  expect(joined["One v1"]).toBeLessThan(switched["One v1"] + (6 - playhead) + 0.3);

  // Track one's line is about its current version, v2; the picker says what was played of each.
  await page.goto(`${projectUrl}?track=${one}`);
  const row = (title: string) => page.getByRole("table", { name: "Tracks" }).getByRole("row", { name: title, exact: true });
  await expect(row("One")).toContainText("v2 · 0:06 · 2 versions · Partly played by a guest");
  await expect(row("Two")).toContainText("v1 · 0:06 · Partly played by a guest");
  await page.getByRole("button", { name: /Mix version/ }).click();
  await expect(page.getByRole("option", { name: /^v2/ })).toContainText("Partly played by a guest");
  await expect(page.getByRole("option", { name: /^v1/ })).toContainText("Played by a guest");
  await ctx.close();
});
