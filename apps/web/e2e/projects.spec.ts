import { expect, test, type Page } from "@playwright/test";
import { ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { signIn } from "./mailpit";
import { wav } from "./share";
import { newProject, PROJECT_URL } from "./projects";
import { adminCountSongs, adminCreateSong, adminProjectSongs, decodeSession, publicAuth } from "./tamper";
import { DEV, DEV2 } from "./users";

// Projects (ADR 0017, #199): Projects replaces the song list, and every song is a track of a project.

const SONG_URL = /\/songs\/[0-9a-f-]{36}$/;
const tracks = (page: Page) => page.getByRole("table", { name: "Tracks" });
const back = (page: Page) => page.getByRole("link", { name: /^← / });

async function addTrack(page: Page, title: string) {
  await page.getByRole("link", { name: "Add track" }).click();
  await page.getByLabel("Track title").fill(title);
  await page.getByLabel("Mix file").setInputFiles({ name: `${title}.wav`, mimeType: "audio/wav", buffer: wav(1) });
  await page.getByRole("button", { name: "Add track and upload" }).click();
  await expect(page).toHaveURL(SONG_URL, { timeout: 30_000 });
}

test("create a project, add two tracks in order, and edit its details", async ({ page }) => {
  const title = `Night drive ${Date.now()}`;
  await signIn(page, DEV);
  await page.getByRole("link", { name: "New project" }).click();
  const path = await newProject(page, title, { artist: "The Vales", client: "J.M." });
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  await expect(page.getByText("The Vales · Empty")).toBeVisible();
  await expect(page.getByText("Client: J.M.")).toBeVisible();
  await expect(page.getByText("Studio only").first()).toBeVisible();
  await expect(page.getByText("No tracks yet")).toBeVisible();

  await page.getByRole("link", { name: "Add track" }).click();
  await expect(page.getByText(/goes in as track 01/)).toBeVisible();
  await back(page).click();
  await addTrack(page, "Headlights");
  await expect(page.getByText(/Track 01 of/)).toHaveCount(0); // a single doesn't number its track
  await back(page).click();
  await expect(page).toHaveURL(path);
  await addTrack(page, "Overpass");
  await expect(page.getByText("Track 02 of 2")).toBeVisible();
  await back(page).click();

  const rows = tracks(page).getByRole("row");
  await expect(rows.nth(1)).toContainText("01");
  await expect(rows.nth(1)).toContainText("Headlights");
  await expect(rows.nth(2)).toContainText("02");
  await expect(rows.nth(2)).toContainText("Overpass");
  await expect(page.getByText("The Vales · 2 tracks")).toBeVisible();
  const projectId = path.split("/").pop()!;
  expect((await adminProjectSongs(projectId)).map((s) => [s.title, s.position])).toEqual([
    ["Headlights", 1],
    ["Overpass", 2],
  ]);

  // Edit details: a modal over the page. Clearing the artist removes it; the client changes.
  await page.getByRole("button", { name: "Edit details" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit details" });
  await expect(dialog.getByLabel("Title")).toHaveValue(title);
  await dialog.getByLabel("Artist").fill("");
  await dialog.getByLabel(/^Client/).fill("K.A.");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Client: K.A.")).toBeVisible();
  await expect(page.getByText("2 tracks", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("The Vales")).toHaveCount(0);

  // Esc closes without saving.
  await page.getByRole("button", { name: "Edit details" }).click();
  await dialog.getByLabel(/^Client/).fill("Not saved");
  await dialog.getByLabel(/^Client/).press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Client: K.A.")).toBeVisible();

  // Projects lists it with its track count; the row opens the project page.
  await back(page).click();
  await expect(page).toHaveURL("/projects");
  const row = page.getByRole("table", { name: "Projects" }).getByRole("row").filter({ hasText: title });
  await expect(row).toContainText("2");
  await row.getByRole("link", { name: title }).click();
  await expect(page).toHaveURL(path);
});

test("a single in one form: New project with a first track opens its song page", async ({ page }) => {
  const title = `Gold leaf ${Date.now()}`;
  await signIn(page, DEV);
  await page.goto("/projects/new");
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByLabel("Artist").fill("Mira Sol");
  await page.getByLabel("First track").setInputFiles({ name: "gold leaf.wav", mimeType: "audio/wav", buffer: wav(1) });
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page).toHaveURL(SONG_URL, { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible(); // the track takes the project title
  await expect(page.getByText(/Mira Sol · Created/)).toBeVisible();
  await back(page).click();
  await expect(page).toHaveURL(PROJECT_URL);
  await expect(page.getByText("Mira Sol · 1 track")).toBeVisible();
  await expect(tracks(page)).toContainText("gold leaf.wav");
});

test("a whitespace-only project title is rejected by the server", async ({ page }) => {
  await signIn(page, DEV);
  await page.goto("/projects/new");
  await page.getByLabel("Title", { exact: true }).fill("   "); // passes the browser's `required` check
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByText("Title must be 1–200 characters.")).toBeVisible();
  await expect(page).toHaveURL("/projects/new");
});

test("the old song list and New song addresses go to Projects", async ({ page }) => {
  await signIn(page, DEV);
  await page.goto("/songs");
  await expect(page).toHaveURL("/projects");
  await page.goto("/songs/new");
  await expect(page).toHaveURL("/projects/new");
});

test("another workspace can't see or open my projects", async ({ page, browser }) => {
  const title = `Private project ${Date.now()}`;
  await signIn(page, DEV);
  const path = await newProject(page, title, { client: "Secret client" });

  const other = await browser.newContext();
  const page2 = await other.newPage();
  await signIn(page2, DEV2);
  await expect(page2.getByRole("heading", { name: "Projects", level: 1 })).toBeVisible();
  await expect(page2.getByText(title)).toHaveCount(0);
  await page2.goto(path);
  await expect(page2.getByRole("heading", { name: "Project not found" })).toBeVisible();
  await page2.goto(`${path}/tracks/new`);
  await expect(page2.getByLabel("Track title")).toHaveCount(0);
  await other.close();
});

// --- Delete a project: database first, then every song's audio in storage (ADR 0016, via ADR 0017) ---
const s3 = new S3Client({
  region: "us-east-1",
  endpoint: "http://127.0.0.1:55340",
  forcePathStyle: true,
  credentials: { accessKeyId: "mixdown-dev", secretAccessKey: "mixdown-dev-secret" },
});
async function songObjects(songId: string): Promise<string[]> {
  const keys: string[] = [];
  let token: string | undefined;
  do {
    const out = await s3.send(new ListObjectsV2Command({ Bucket: "mixdown-local", ContinuationToken: token }));
    for (const o of out.Contents ?? []) if (o.Key?.includes(`/${songId}/`)) keys.push(o.Key);
    token = out.IsTruncated ? out.NextContinuationToken : undefined;
  } while (token);
  return keys;
}

test("delete a project: its tracks and their audio go too", async ({ page }) => {
  const title = `Doomed ${Date.now()}`;
  await signIn(page, DEV);
  const path = await newProject(page, title);
  await addTrack(page, "One");
  await back(page).click();
  await addTrack(page, "Two");
  await back(page).click();
  const songIds = (await adminProjectSongs(path.split("/").pop()!)).map((s) => s.id);
  expect(songIds).toHaveLength(2);
  for (const id of songIds) expect((await songObjects(id)).length).toBeGreaterThan(0);

  await page.getByRole("button", { name: "Delete project…" }).click();
  const dialog = page.getByRole("dialog", { name: `Delete ${title}?` });
  await expect(dialog.getByTestId("delete-counts")).toContainText("2 tracks");
  await expect(dialog.getByTestId("delete-counts")).toContainText("One, Two");
  await expect(dialog.getByTestId("delete-counts")).toContainText("2 versions");
  const confirm = dialog.getByRole("button", { name: "Delete project" });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel(/^Type .* to confirm$/).fill(title);
  await confirm.click();

  await expect(page).toHaveURL("/projects");
  await expect(page.getByText(`Deleted ${title}.`, { exact: true })).toBeVisible();
  await expect(page.getByRole("table", { name: "Projects" }).getByText(title)).toHaveCount(0);
  for (const id of songIds) expect(await songObjects(id)).toEqual([]);
  expect(await adminProjectSongs(path.split("/").pop()!)).toEqual([]);
  await page.goto(path);
  await expect(page.getByRole("heading", { name: "Project not found" })).toBeVisible();
});

test("another workspace and a cross-origin request can't edit or delete a project", async ({ page, browser }) => {
  const title = `Keep ${Date.now()}`;
  await signIn(page, DEV);
  const path = await newProject(page, title);
  const projectId = path.split("/").pop()!;

  const other = await browser.newContext();
  const page2 = await other.newPage();
  await signIn(page2, DEV2);
  const call = (p: Page, method: string, body?: unknown) =>
    p.evaluate(
      async ({ url, method, body }) =>
        (
          await fetch(url, {
            method,
            headers: { "content-type": "application/json" },
            body: body === undefined ? undefined : JSON.stringify(body),
          })
        ).status,
      { url: `/api/projects/${projectId}`, method, body },
    );
  expect(await call(page2, "PATCH", { title: "Hijacked" })).toBe(403);
  expect(await call(page2, "DELETE")).toBe(403);
  await other.close();

  const res = await page.request.delete(`/api/projects/${projectId}`, {
    headers: { origin: "https://evil.example", "content-type": "application/json" },
  });
  expect(res.status()).toBe(403);
  await page.reload();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
});

// Tamper (ADR 0017): the composite FK keeps a song in a project of its own workspace, even through the raw API.
test("an engineer can't add a song to another workspace's project through the raw API", async ({ page }) => {
  const foreign = await adminCreateSong(DEV2, `dev2 project ${Date.now()}`);
  await signIn(page, DEV);
  const token = decodeSession(await page.context().cookies())?.access_token;
  expect(token).toBeTruthy();
  const { auth, anon } = publicAuth();
  const rest = auth.replace(/\/auth\/v1$/, "/rest/v1");
  const headers = { apikey: anon, Authorization: `Bearer ${token}`, "content-type": "application/json" };
  const [{ workspace_id: mine }] = (await (await fetch(`${rest}/workspace_members?select=workspace_id`, { headers })).json()) as {
    workspace_id: string;
  }[];

  const title = `Smuggled ${Date.now()}`;
  for (const workspace_id of [mine, foreign.workspace_id]) {
    const res = await fetch(`${rest}/songs`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspace_id, title, project_id: foreign.project_id }),
    });
    expect(res.ok, `insert with workspace ${workspace_id === mine ? "mine" : "theirs"}`).toBe(false);
  }
  expect(await adminCountSongs(title)).toBe(0);
});
