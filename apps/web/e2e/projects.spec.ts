import { expect, test, type Page } from "@playwright/test";
import { ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { signIn } from "./mailpit";
import { wav } from "./share";
import { addTrack as addTrackOnPage, newProject, openNewProject, projectMenu, TRACK_URL } from "./projects";
import { adminAddTrack, adminAddVersion, adminCountTracks, adminCreateTrack, adminProjectTracks, adminSql, captureAction, decodeSession, expectFailedSaveRefocuses, expectOriginRefused, publicAuth, replayAction } from "./tamper";
import { DEV, DEV2 } from "./users";

// Projects (ADR 0017, #199): Projects replaces the track list, and every track is a track of a project.

const tracks = (page: Page) => page.getByRole("table", { name: "Tracks" });
const back = (page: Page) => page.getByRole("link", { name: /^← / });

async function addTrack(page: Page, title: string) {
  await addTrackOnPage(page, title, { name: `${title}.wav`, mimeType: "audio/wav", buffer: wav(1) });
}

test("create a project, add two tracks in order, and edit its details", async ({ page }) => {
  const title = `Night drive ${Date.now()}`;
  await signIn(page, DEV);
  const path = await newProject(page, title, { artist: "The Vales", client: "J.M." });
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  await expect(page.getByText("The Vales · Empty")).toBeVisible();
  await expect(page.getByText("Client: J.M.")).toBeVisible();
  await expect(page.getByText("Studio only").first()).toBeVisible();
  await expect(page.getByText("No tracks yet")).toBeVisible();

  await addTrack(page, "Headlights");
  // Back on the project page with the track selected (#246); a single doesn't list a sheet.
  await expect(page).toHaveURL(new RegExp(`${path}\\?track=`));
  await expect(tracks(page)).toHaveCount(0);
  await addTrack(page, "Overpass");
  await expect(tracks(page).getByRole("row", { name: "Overpass", exact: true })).toHaveAttribute("aria-current", "true");

  const rows = tracks(page).getByRole("row");
  await expect(rows.nth(1)).toContainText("01");
  await expect(rows.nth(1)).toContainText("Headlights");
  await expect(rows.nth(2)).toContainText("02");
  await expect(rows.nth(2)).toContainText("Overpass");
  await expect(page.getByText("The Vales · 2 tracks")).toBeVisible();
  const projectId = path.split("/").pop()!;
  expect((await adminProjectTracks(projectId)).map((s) => [s.title, s.position])).toEqual([
    ["Headlights", 1],
    ["Overpass", 2],
  ]);

  // Edit details, from the ⋯ menu (#462): a modal over the page. Clearing the artist removes it; the client changes.
  await projectMenu(page, "Edit details…");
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
  await projectMenu(page, "Edit details…");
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

test("a single in one form: New project with a first track opens its track page", async ({ page }) => {
  const title = `Gold leaf ${Date.now()}`;
  await signIn(page, DEV);
  const dialog = await openNewProject(page);
  await dialog.getByLabel("Title", { exact: true }).fill(title);
  await dialog.getByLabel("Artist").fill("Mira Sol");
  await dialog.getByTestId("add-files-input").setInputFiles({ name: "gold leaf.wav", mimeType: "audio/wav", buffer: wav(1) });
  await dialog.getByRole("button", { name: "Create project" }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible(); // the track takes the project title
  await expect(page.getByText("Mira Sol · 1 track")).toBeVisible();
  await expect(page.getByRole("region", { name: "Mix" })).toContainText("gold leaf", { timeout: 30_000 }); // uploads in place (#351)
});

test("a whitespace-only project title is rejected by the server", async ({ page }) => {
  await signIn(page, DEV);
  const dialog = await openNewProject(page);
  await dialog.getByLabel("Title", { exact: true }).fill("   "); // passes the browser's `required` check
  await dialog.getByRole("button", { name: "Create project" }).click();
  await expect(dialog.getByText("Title must be 1–200 characters.")).toBeVisible();
  await expect(page).toHaveURL("/projects");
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
  await other.close();
});

// --- Delete a project: database first, then every track's audio in storage (ADR 0016, via ADR 0017) ---
const s3 = new S3Client({
  region: "us-east-1",
  endpoint: "http://127.0.0.1:55340",
  forcePathStyle: true,
  credentials: { accessKeyId: "mixdown-dev", secretAccessKey: "mixdown-dev-secret" },
});
async function trackObjects(trackId: string): Promise<string[]> {
  const keys: string[] = [];
  let token: string | undefined;
  do {
    const out = await s3.send(new ListObjectsV2Command({ Bucket: "mixdown-local", ContinuationToken: token }));
    for (const o of out.Contents ?? []) if (o.Key?.includes(`/${trackId}/`)) keys.push(o.Key);
    token = out.IsTruncated ? out.NextContinuationToken : undefined;
  } while (token);
  return keys;
}

test("delete a project: its tracks and their audio go too", { tag: "@webkit" }, async ({ page }) => {
  const title = `Doomed ${Date.now()}`;
  await signIn(page, DEV);
  const path = await newProject(page, title);
  await addTrack(page, "One");
  await addTrack(page, "Two"); // each lands back on the project page (#246)
  const trackIds = (await adminProjectTracks(path.split("/").pop()!)).map((s) => s.id);
  expect(trackIds).toHaveLength(2);
  for (const id of trackIds) expect((await trackObjects(id)).length).toBeGreaterThan(0);

  await projectMenu(page, "Delete project…");
  const dialog = page.getByRole("dialog", { name: `Delete ${title}?` });
  await expect(dialog.getByTestId("delete-counts")).toContainText("2 tracks");
  await expect(dialog.getByTestId("delete-counts")).toContainText("One, Two");
  await expect(dialog.getByTestId("delete-counts")).toContainText("2 versions");
  const confirm = dialog.getByRole("button", { name: "Delete project" });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel(/^Type .* to confirm$/).fill(title);
  // A failed delete puts focus back in the field, described by the error (#752).
  await expectFailedSaveRefocuses(page, dialog.getByLabel(/^Type .* to confirm$/), () => confirm.click());
  await confirm.click();

  await expect(page).toHaveURL("/projects");
  await expect(page.getByText(`Deleted ${title}.`, { exact: true })).toBeVisible();
  await expect(page.getByRole("table", { name: "Projects" }).getByText(title)).toHaveCount(0);
  // Polled: a client preview the worker stores after the delete is removed by the worker itself (ADR 0026, #455).
  for (const id of trackIds) await expect.poll(() => trackObjects(id), { timeout: 15_000 }).toEqual([]);
  expect(await adminProjectTracks(path.split("/").pop()!)).toEqual([]);
  await page.goto(path);
  await expect(page.getByRole("heading", { name: "Project not found" })).toBeVisible();
});

test("another workspace and a cross-origin request can't edit or delete a project", async ({ page, browser }) => {
  const title = `Keep ${Date.now()}`;
  await signIn(page, DEV);
  const path = await newProject(page, title);
  const projectId = path.split("/").pop()!;
  // The owner's Save and Delete, captured (never sent), to replay with another session and site.
  await projectMenu(page, "Edit details…");
  await page.getByRole("dialog", { name: "Edit details" }).getByLabel("Title").fill("Captured, never sent");
  const edit = await captureAction(page, () => page.getByRole("dialog", { name: "Edit details" }).getByRole("button", { name: "Save" }).click());
  await page.reload();
  await projectMenu(page, "Delete project…");
  const confirm = page.getByRole("dialog", { name: `Delete ${title}?` });
  await confirm.getByLabel(/^Type .* to confirm$/).fill(title);
  const remove = await captureAction(page, () => confirm.getByRole("button", { name: "Delete project" }).click());
  await page.reload();
  const answer = async (p: Page, call: typeof edit, arg: unknown) => {
    const r = (await replayAction(p.request, call, [arg])) as { ok: boolean; error?: string };
    return r.ok ? "ok" : r.error;
  };

  const other = await browser.newContext();
  const page2 = await other.newPage();
  await signIn(page2, DEV2);
  expect(await answer(page2, edit, { projectId, title: "Hijacked" })).toBe("You can't edit this project.");
  expect(await answer(page2, remove, { projectId, deliveryId: null })).toBe("You can't delete this project. It may already be deleted.");
  await other.close();

  await expectOriginRefused(page.request, edit, [{ projectId, title: "Hijacked" }]);
  await expectOriginRefused(page.request, remove, [{ projectId, deliveryId: null }]);
  expect(await answer(page, edit, { projectId, title: " " })).toBe("Title must be 1–200 characters.");
  await page.reload();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();

  // The owner's same calls work (so the refusals above weren't the request's fault).
  expect(await answer(page, edit, { projectId, title: `${title} (final)` })).toBe("ok");
  expect(await answer(page, remove, { projectId, deliveryId: null })).toBe("ok");
  await page.goto(path);
  await expect(page.getByRole("heading", { name: "Project not found" })).toBeVisible();
});

// Tamper (ADR 0017): the composite FK keeps a track in a project of its own workspace, even through the raw API.
test("an engineer can't add a track to another workspace's project through the raw API", async ({ page }) => {
  const foreign = await adminCreateTrack(DEV2, `dev2 project ${Date.now()}`);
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
    const res = await fetch(`${rest}/tracks`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspace_id, title, project_id: foreign.project_id }),
    });
    expect(res.ok, `insert with workspace ${workspace_id === mine ? "mine" : "theirs"}`).toBe(false);
  }
  expect(await adminCountTracks(title)).toBe(0);
});

test("#694 a long title and artist end in an ellipsis inside the Projects card on a phone", async ({ page }) => {
  const title = `The Machines Of God (25th Anniversary Deluxe Remaster) ${Date.now()}`;
  await signIn(page, DEV);
  await newProject(page, title, { artist: "An Artist With A Very Long Name And Several Featured Guests" });
  // Wider than the card would let the table grow past it (auto layout): the text must cut with an ellipsis instead.
  const cutInside = (el: Element) => {
    const card = el.closest("table")!.parentElement!.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    return { truncated: el.scrollWidth > el.clientWidth, inside: box.left >= card.left && box.right <= card.right };
  };
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 700 });
    await page.goto("/projects");
    const row = page.getByRole("table", { name: "Projects" }).getByRole("row", { name: title });
    expect(await row.getByRole("link", { name: title }).evaluate(cutInside)).toEqual({ truncated: true, inside: true });
    expect(await row.getByText(/^An Artist With/).evaluate(cutInside)).toEqual({ truncated: true, inside: true });
    // The track count stays on a phone row (on the line under the title since #697), inside the card.
    expect(await row.getByText("Empty", { exact: true }).evaluate(cutInside)).toMatchObject({ inside: true });
  }
});

test("#697, #229 a row says its stage, next step, open comments and how long ago it changed; on a phone, all under the title", async ({ page }) => {
  const title = `Long Night In The Control Room (Extended Version) ${Date.now()}`;
  const artist = "An Artist With A Very Long Name And Several Featured Guests";
  await signIn(page, DEV);
  const projectId = (await newProject(page, title, { artist })).split("/")[2];
  const trackId = await adminAddTrack(DEV, projectId, "Opener");
  const note = (n: number, resolved = false) =>
    adminSql(
      `insert into public.comments (track_id, version_id, at_ms, body, author_user_id, author_name, resolved_at)
       select id, current_version_id, ${n * 1000}, 'Note ${n}', created_by, 'R.G.', ${resolved ? "now()" : "null"}
       from public.tracks where id = '${trackId}'`,
    );
  // Counted: the current version's unresolved comments only. Not counted: one on v1, one resolved on v2.
  await adminAddVersion(DEV, trackId, 1);
  note(1);
  await adminAddVersion(DEV, trackId, 2);
  note(2);
  note(3);
  note(4, true);
  // Not counted either (#266): a reply, which belongs to note 2's thread.
  adminSql(
    `insert into public.comments (track_id, version_id, parent_id, body, author_user_id, author_name)
     select track_id, version_id, id, 'Reply', author_user_id, 'R.G.' from public.comments
     where track_id = '${trackId}' and body = 'Note 2'`,
  );
  const row = page.getByRole("table", { name: "Projects" }).getByRole("row", { name: title });

  await page.goto("/projects");
  await expect(row.getByTestId("project-meta")).toHaveText(new RegExp(`^${artist}\\s*·\\s*1 track$`), { useInnerText: true });
  await expect(row.getByRole("cell").nth(1)).toHaveText(/^Draft\s*Next: share it with your client · 2 open comments$/);
  await expect(row.getByRole("cell").nth(2)).toHaveText(/^(Just now|\d+ min ago)$/);
  // Desktop: only the title and artist give way; STAGE and UPDATED show whole.
  const whole = (el: Element) => el.scrollWidth <= el.clientWidth;
  for (const i of [1, 2]) expect(await row.getByRole("cell").nth(i).evaluate(whole)).toBe(true);

  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 700 });
    await page.goto("/projects");
    const card = await page.getByRole("table", { name: "Projects" }).locator("..").boundingBox();
    // Title, then artist (cut short), track count, the stage tag and its line, each inside the card.
    for (const part of [row.getByRole("link", { name: title }), row.getByText("1 track", { exact: true }), row.getByText("2 open comments").locator("visible=true"), row.getByText("Draft").locator("visible=true")]) {
      await expect(part).toBeVisible();
      const box = (await part.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(card!.x);
      expect(box.x + box.width).toBeLessThanOrEqual(card!.x + card!.width);
    }
    await expect(row.getByText(artist)).toBeVisible();
    // STAGE and UPDATED are hidden: the title's cell and the ⋯ menu's (#615) are left.
    await expect(row.getByRole("cell")).toHaveCount(2);
    await expect(row.getByRole("button", { name: `Actions for ${title}` })).toBeInViewport({ ratio: 1 });
  }
});
