import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { clientPage, wav } from "./share";
import { newProject } from "./projects";
import { adminAddTrack, adminCreateSong, decodeSession, publicAuth } from "./tamper";
import { DEV } from "./users";

// The project review link (#20, ADR 0017): one link per project, the client's project view (mockup A2: the player on
// top, the track sheet beneath it, then the track's comments), and access checked live through each song's project.

const sheet = (page: Page) => page.getByRole("table", { name: "Tracks" });
const row = (page: Page, title: string) => sheet(page).getByRole("row").filter({ hasText: title });

/** Adds a track with a mix from the project page's Add track form; returns the song page URL. */
async function addTrack(page: Page, projectPath: string, title: string, seconds: number) {
  await page.goto(`${projectPath}/tracks/new`);
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Mix").setInputFiles({ name: `${title}.wav`, mimeType: "audio/wav", buffer: wav(seconds) });
  await page.getByRole("button", { name: "Add track and upload" }).click();
  await expect(page).toHaveURL(/\/songs\/[0-9a-f-]{36}$/, { timeout: 30_000 });
  return page.url();
}

test("a client opens a project link, switches tracks and comments on track 2", async ({ page, browser }) => {
  const stamp = Date.now();
  const title = `Night drive ${stamp}`;
  await signIn(page, DEV);
  const projectPath = await newProject(page, title, { artist: "The Testers", client: "C.S." });
  const projectId = projectPath.split("/").pop()!;
  const one = `Headlights ${stamp}`;
  const two = `Overpass ${stamp}`;
  const three = `Static bloom ${stamp}`;
  const oneUrl = await addTrack(page, projectPath, one, 6);
  const twoUrl = await addTrack(page, projectPath, two, 8);
  await adminAddTrack(DEV, projectId, three); // no mix yet
  const idOf = (url: string) => url.split("/").pop()!;

  // The link lives on the project page; the song page points there.
  await page.goto(twoUrl);
  const songCard = page.getByRole("region", { name: "Share with client" });
  await expect(songCard).toContainText("Not shared yet");
  await page.goto(projectPath);
  const panel = page.getByRole("region", { name: "Share with client" });
  await expect(panel).toContainText(`One link for every track in ${title}`);
  await panel.getByRole("button", { name: "Create share link" }).click();
  const field = panel.getByLabel("Share link");
  await expect(field).toHaveValue(/\/s\//);
  const sharePath = new URL(await field.inputValue()).pathname;
  await page.goto(twoUrl);
  await expect(songCard).toContainText(`Shared with ${title}'s link`);

  // A fresh browser: Listen opens the project view on track 1.
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await expect(client.getByRole("heading", { name: "Mixes have been shared with you" })).toBeVisible();
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(new RegExp(`/review/${projectId}$`));
  await expect(client.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(client.getByText("The Testers · 3 tracks")).toBeVisible();
  await expect(client.getByText("C.S.")).toHaveCount(0); // never the studio's client name
  await expect(client.getByRole("heading", { level: 2, name: one })).toBeVisible();
  await expect(client.getByText("Track 1 of 3")).toBeVisible();
  await expect(row(client, one)).toHaveAttribute("aria-current", "true");
  await expect(row(client, one)).toContainText("0:06");
  // A track with no mix yet is listed but not a link.
  await expect(row(client, three)).toContainText("No mix yet");
  await expect(row(client, three).getByRole("link")).toHaveCount(0);
  // Player first, then the track sheet, then the comments (mockup A2).
  const top = async (name: string) => (await client.getByRole(name === "Tracks" ? "table" : "region", { name }).boundingBox())!.y;
  expect(await top("Mix")).toBeLessThan(await top("Tracks"));
  expect(await top("Tracks")).toBeLessThan(await top("Comments"));

  // Switch to track 2 and comment on it.
  await row(client, two).getByRole("link", { name: two }).click();
  await expect(client).toHaveURL(new RegExp(`/review/${projectId}\\?song=${idOf(twoUrl)}$`));
  await expect(client.getByRole("heading", { level: 2, name: two })).toBeVisible();
  await expect(row(client, two)).toHaveAttribute("aria-current", "true");
  const audio = client.locator("audio");
  await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => a.duration), { timeout: 15_000 }).toBeCloseTo(8, 0);
  await client.getByLabel("Comment", { exact: true }).focus();
  await client.getByLabel("Your name").fill("C.S.");
  await client.getByLabel("Comment", { exact: true }).fill("Snare on track two");
  await client.getByRole("button", { name: "Post comment" }).click();
  await expect(client.getByRole("region", { name: "Comments" })).toContainText("Snare on track two");

  // It's on track 2 for the engineer, not on track 1.
  await page.goto(twoUrl);
  await expect(page.getByRole("region", { name: "Comments" })).toContainText("Snare on track two");
  await client.goto(`/review/${projectId}?song=${idOf(oneUrl)}`);
  await expect(client.getByRole("region", { name: "Comments" })).not.toContainText("Snare on track two");

  // An old per-song bookmark lands on that track in the project view, keeping ?v=.
  await client.goto(`/listen/${idOf(twoUrl)}?v=1`);
  await expect(client).toHaveURL(new RegExp(`/review/${projectId}\\?song=${idOf(twoUrl)}&v=1$`));

  // Revoking the project's link cuts off every track.
  await page.goto(projectPath);
  page.once("dialog", (d) => d.accept());
  await panel.getByRole("button", { name: "Revoke" }).click();
  await expect(panel.getByRole("button", { name: "Create share link" })).toBeVisible();
  for (const url of [oneUrl, twoUrl]) {
    const res = await client.goto(`/review/${projectId}?song=${idOf(url)}`);
    expect(res?.status()).toBe(404);
  }
  await ctx.close();
});

// Tamper (ADR 0017): a guest of one project can't read a song outside it through the raw API, even in the same studio.
test("a project guest can't read a song outside the project through the raw API", async ({ page, browser }) => {
  const shared = await adminCreateSong(DEV, `Shared ${Date.now()}`);
  const outside = await adminCreateSong(DEV, `Outside ${Date.now()}`);
  await signIn(page, DEV);
  await page.goto(`/projects/${shared.project_id}`);
  const panel = page.getByRole("region", { name: "Share with client" });
  await panel.getByRole("button", { name: "Create share link" }).click();
  const sharePath = new URL(await panel.getByLabel("Share link").inputValue()).pathname;

  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/review\//);
  const token = decodeSession(await ctx.cookies())?.access_token;
  expect(token).toBeTruthy();
  const { auth, anon } = publicAuth();
  const rest = auth.replace(/\/auth\/v1$/, "/rest/v1");
  const headers = { apikey: anon, Authorization: `Bearer ${token}` };
  const read = async (table: string, query: string) =>
    (await (await fetch(`${rest}/${table}?${query}`, { headers })).json()) as unknown[];

  // Positive control: the same session reads the shared project's song, so the empty reads below mean something.
  expect(await read("songs", `select=id&id=eq.${shared.id}`)).toHaveLength(1);
  expect(await read("songs", `select=id&id=eq.${outside.id}`)).toEqual([]);
  expect(await read("projects", `select=id&id=eq.${outside.project_id}`)).toEqual([]);
  expect(await read("songs", `select=id&project_id=eq.${outside.project_id}`)).toEqual([]);
  const res = await client.goto(`/review/${outside.project_id}`);
  expect(res?.status()).toBe(404);
  await ctx.close();
});
