import { expect, test, type Page } from "@playwright/test";
import { signIn } from "./mailpit";
import { adminAddTrack, adminAddVersion, adminCreateTrack, adminSql, captureAction, decodeSession, replayAction, userRpc } from "./tamper";
import { DEV, DEV2 } from "./users";
import { pickNextVersion, projectMenu } from "./projects";
import { wav } from "./share";

// Release files (#103, ADR 0025, mockup B): upload a delivery render (asked before it uploads, #585), release one version per track with an explicit
// payment choice, see what to do next (#584: the Released panel), see it delivered on the project page (said once in the
// header), then withdraw, which leaves a line on the release form. The database's refusals (deletes while active,
// who may release) are pgTAP's; here, one tamper test that another studio can't release through the Server Action.

const sheet = (page: Page) => page.getByRole("table", { name: "Tracks" });
const row = (page: Page, title: string) => sheet(page).getByRole("row", { name: title, exact: true });

/** An album: A (v1 approved by J.M. through the database, then, unless `v2` is false, v2 added) and B (v1, not approved). */
async function setUp(page: Page, { v2 = true } = {}) {
  const stamp = Date.now();
  const a = `Low tide ${stamp}`;
  const b = `Coda ${stamp}`;
  await signIn(page, DEV);
  const track = await adminCreateTrack(DEV, `Album ${stamp}`);
  // adminCreateTrack names the track after the project; rename it so the project is an album of A and B.
  adminSql(`update public.tracks set title = '${a}' where id = '${track.id}'`);
  const trackB = await adminAddTrack(DEV, track.project_id, b);
  await adminAddVersion(DEV, track.id, 1);
  await adminAddVersion(DEV, trackB, 1);
  const v1 = adminSql(`select id from public.versions where track_id = '${track.id}' and version_number = 1`);
  const user = decodeSession(await page.context().cookies())!.user!.id;
  adminSql(`
    with s as (insert into public.review_submissions (project_id, actor_id, display_name)
               values ('${track.project_id}', '${user}', 'J.M.') returning id)
    insert into public.review_actions (submission_id, track_id, version_id, action, actor_id, display_name)
    select s.id, '${track.id}', '${v1}', 'approve', '${user}', 'J.M.' from s;`);
  if (v2) await adminAddVersion(DEV, track.id, 2);
  return { a, b, projectId: track.project_id, trackA: track.id, trackB };
}

test("upload a delivery render, release, see it delivered, withdraw", async ({ page }) => {
  test.slow(); // several page loads, an upload and admin setup
  const { a, b, projectId, trackA } = await setUp(page, { v2: false });
  await page.goto(`/projects/${projectId}?track=${trackA}`);

  // A has an approval but B doesn't, and there's no link: Share is the amber action (#696), Release files is there but quiet.
  const release = page.getByRole("link", { name: "Release files" });
  await expect(release).not.toHaveClass(/bg-primary/);
  await expect(page.getByRole("button", { name: "Share", exact: true })).toHaveClass(/bg-primary/);

  // Upload v2's dialog on an approved track asks first (#585, #769): the file to deliver instead of v1 (picked), or a new mix for review.
  const file = { name: "a master.wav", mimeType: "audio/wav", buffer: wav(2) };
  const ask = page.getByRole("dialog", { name: `Upload v2 of ${a}` });
  await pickNextVersion(page, 2, file, a);
  await expect(ask).toContainText("J.M. approved v1. What is a master.wav?");
  await expect(ask.getByRole("radio", { name: /^The file to deliver instead of v1/ })).toBeChecked();
  await expect(ask.getByRole("radio", { name: /^A new mix for review/ })).not.toBeChecked();
  // Cancel uploads nothing.
  await ask.getByRole("button", { name: "Cancel" }).click();
  await expect(ask).toBeHidden();
  // A file dropped on the player asks the same (#769), before anything uploads.
  const player = page.getByRole("region", { name: "Mix", exact: true });
  const dataTransfer = await page.evaluateHandle((base64) => {
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], "a master.wav", { type: "audio/wav" }));
    return dt;
  }, file.buffer.toString("base64"));
  for (const type of ["dragenter", "dragover", "drop"]) await player.dispatchEvent(type, { dataTransfer });
  await expect(page.getByTestId("render-ask")).toContainText("J.M. approved v1. What is a master.wav?");
  // On a phone it's a bottom sheet with its buttons stacked, as every dialog (#900).
  const wide = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  const sheetBox = (await page.getByTestId("render-ask").boundingBox())!;
  expect(sheetBox).toMatchObject({ x: 0, width: 390 });
  expect(sheetBox.y + sheetBox.height).toBeCloseTo(844, 0);
  expect((await page.getByTestId("render-ask").getByRole("button", { name: "Cancel" }).boundingBox())!.width).toBeGreaterThan(300);
  await page.setViewportSize(wide);
  await page.getByTestId("render-ask").getByRole("button", { name: "Cancel" }).click();
  await expect(ask).toBeHidden();
  // An answer from a page that's out of date is refused (#585): the approval of v1 is withdrawn while the question is open.
  const approval = adminSql(`select id from public.review_actions where track_id = '${trackA}' and action = 'approve'`);
  await pickNextVersion(page, 2, file, a);
  adminSql(`
    insert into public.review_actions (track_id, version_id, action, withdraws_action_id, actor_id, display_name)
    select track_id, version_id, 'withdraw', id, actor_id, display_name from public.review_actions where id = '${approval}';`);
  await ask.getByRole("button", { name: "Upload v2" }).click();
  await expect(page.getByText("This track changed since the page loaded. Reload the page and upload again.")).toBeVisible({ timeout: 30_000 });
  expect(adminSql(`select count(*) from public.versions where track_id = '${trackA}'`)).toBe("1");
  // Approved again (a new approval), and the page reloaded: the same question now saves the render.
  adminSql(`
    with s as (insert into public.review_submissions (project_id, actor_id, display_name)
               select project_id, actor_id, display_name from public.review_submissions
               where id = (select submission_id from public.review_actions where id = '${approval}') returning id, actor_id)
    insert into public.review_actions (submission_id, track_id, version_id, action, actor_id, display_name)
    select s.id, a.track_id, a.version_id, 'approve', a.actor_id, a.display_name from s, public.review_actions a where a.id = '${approval}';`);
  await page.reload();
  await pickNextVersion(page, 2, file, a);
  await ask.getByRole("button", { name: "Upload v2" }).click();
  const versionsOfA = () =>
    adminSql(`select string_agg(v.version_number || ':' || coalesce(f.version_number::text, '-'), ',' order by v.version_number)
              from public.versions v left join public.versions f on f.id = v.delivers_for_version_id where v.track_id = '${trackA}'`);
  // Saved as v2, the render of v1, and never current: v1 stays current and approved, with no question after it.
  await expect.poll(versionsOfA, { timeout: 30_000 }).toBe("1:-,2:1");
  await expect(page.getByTestId("track-upload-status")).toHaveCount(0);
  const currentOfA = () =>
    adminSql(`select v.version_number from public.tracks t join public.versions v on v.id = t.current_version_id where t.id = '${trackA}'`);
  expect(currentOfA()).toBe("1");
  await expect(row(page, a).getByTestId("track-status")).toContainText("Approved");
  await expect(page.getByText("1 of 2 approved")).toBeVisible();
  await expect(page.getByText(/Deliver v2 instead/)).toHaveCount(0);

  await release.click();
  await expect(page).toHaveURL(`/projects/${projectId}/delivery`);
  await expect(page.getByRole("heading", { level: 1, name: "Release files" })).toBeVisible();
  const tracks = page.getByTestId("release-track");
  await expect(tracks).toHaveCount(2);
  // A delivers its render by default; B isn't approved and warns, without blocking.
  await expect(tracks.nth(0).getByRole("combobox", { name: a })).toHaveValue(
    adminSql(`select v.id from public.versions v join public.tracks t on t.id = v.track_id where t.title = '${a}' and v.version_number = 2`),
  );
  await expect(tracks.nth(0)).toContainText("Delivery render of approved v1");
  await expect(tracks.nth(1).getByTestId("unapproved-warning")).toHaveText(/Not approved yet\. It goes out as it is if you release now\./);
  // No payment choice yet: nothing to release.
  const go = page.getByRole("button", { name: "Release files" });
  await expect(go).toBeDisabled();
  await page.getByRole("radio", { name: /Free download/ }).check();
  await go.click();

  // The delivery: released, free, both tracks with the file and what it stands for.
  await expect(page.getByRole("heading", { level: 1, name: "Delivery" })).toBeVisible();
  // One card (#601): the delivery and its files once, each with what it stands for and its downloads.
  const released = page.getByRole("region", { name: "Released" });
  await expect(released.getByTestId("delivery-summary")).toContainText("Free download · 2 tracks");
  await expect(released.getByTestId("download-file").nth(0)).toContainText("stands for approved v1");
  await expect(released.getByTestId("download-file").nth(1)).toContainText("not approved");
  await expect(released.getByTestId("download-file").nth(1)).toContainText("Not downloaded yet");
  // The hashes are off the rows, behind Details under the list (#700): one per file.
  await expect(released.getByTestId("download-file").nth(0)).not.toContainText("sha ");
  const hashes = released.getByTestId("file-hashes");
  await hashes.getByText("Details").click();
  await expect(hashes.locator("dd")).toHaveCount(2);
  await expect(hashes.locator("dd").nth(0)).toHaveText(/^[0-9a-f]{64}$/);

  // Released to the client (#584): tell them yourself, and the project has no live link yet, so Share makes one.
  await expect(released.getByRole("heading", { name: "Released" })).toBeVisible();
  await expect(released).toContainText("Your client can't reach the files yet: the project has no live review link.");
  await expect(released.getByRole("link", { name: "Share…" })).toHaveAttribute("href", `/projects/${projectId}?share`);
  await expect(released.getByTestId("downloads")).toHaveText("No downloads yet");
  // With the client's name and a live link: the link to copy.
  const token = `e2e584_${Date.now()}_${"x".repeat(20)}`;
  adminSql(`
    insert into public.project_studio_notes (project_id, workspace_id, client_name)
    select id, workspace_id, 'J.M.' from public.projects where id = '${projectId}'
    on conflict (project_id) do update set client_name = excluded.client_name;
    insert into public.share_links (project_id, token, created_by)
    select id, '${token}', created_by from public.projects where id = '${projectId}';`);
  await page.reload();
  await expect(released.getByRole("heading", { name: "Released to J.M." })).toBeVisible();
  await expect(released).toContainText("The files are on J.M.'s review link now. Nobody asked for emails, so tell J.M. yourself.");
  await expect(released.getByRole("textbox", { name: "Review link" })).toHaveValue(new RegExp(`/s/${token}$`));
  await expect(released.getByRole("button", { name: "Copy link" })).toBeVisible();
  // Downloads (#360) lists the client's, not the studio's own (members can download to check a file).
  const log = (who: string, name = "null") =>
    adminSql(`
      insert into public.delivery_downloads (delivery_id, item_id, project_id, user_id, display_name)
      select d.id, i.id, d.project_id, ${who}, ${name} from public.deliveries d join public.delivery_items i on i.delivery_id = d.id
      where d.project_id = '${projectId}' and d.withdrawn_at is null and d.replaced_by is null and i.position = 1;`);
  log(`(select created_by from public.projects where id = '${projectId}')`);
  await page.reload();
  await expect(released.getByTestId("downloads")).toHaveText("No downloads yet");
  log(`(select id from auth.users where email = '${DEV2}')`, "'J.M.'");
  await page.reload();
  await expect(released.getByTestId("downloads")).toHaveText("1 of 2 files taken · 1 download");
  // One line per file: who took it and when, or not yet; Every download lists them one by one.
  const files = released.getByTestId("download-file");
  await expect(files.nth(0)).toContainText(/J\.M\.guest · \S/);
  await expect(files.nth(1)).toContainText("Not downloaded yet");
  await released.getByText("Every download").click();
  await expect(released.getByTestId("download-row")).toHaveCount(1);
  await expect(released.getByTestId("download-row")).toContainText("J.M.guest");
  // Past the API's 1000-row cap, the counts stay exact (read page by page).
  adminSql(`
    insert into public.delivery_downloads (delivery_id, item_id, project_id, user_id, display_name, downloaded_at)
    select d.id, i.id, d.project_id, (select id from auth.users where email = '${DEV2}'), 'J.M.', now() - make_interval(mins => g)
    from public.deliveries d join public.delivery_items i on i.delivery_id = d.id, generate_series(1, 1000) g
    where d.project_id = '${projectId}' and d.withdrawn_at is null and d.replaced_by is null and i.position = 1;`);
  await page.reload();
  await expect(released.getByTestId("downloads")).toHaveText("1 of 2 files taken · 1001 downloads");

  // The project page says so once: a Delivered tag on the meta line, which isn't a link, with one in words beside it (#933), and each track's delivered version.
  // No Done button (#700): the back link goes to the project.
  await expect(page.getByRole("link", { name: "Done" })).toHaveCount(0);
  await page.getByRole("link", { name: /^← / }).click();
  await expect(page.getByRole("link", { name: "View delivery", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Delivered/ })).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 }).locator("xpath=..").getByText(/^Delivered/)).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Release files" })).toHaveCount(0);
  await expect(row(page, a).getByTestId("track-status")).toContainText("Delivered v2for approved v1");
  await expect(row(page, b).getByTestId("track-status")).toContainText("Delivered v1");
  // The ⋯ menu opens the delivery too (#933).
  await projectMenu(page, "View delivery");
  await expect(page.getByRole("heading", { level: 1, name: "Delivery" })).toBeVisible();
  await page.getByRole("link", { name: /^← / }).click();
  // A newer upload of A asks again, now that v1 is in the delivery (#585), and the render says it's newer than delivered.
  await pickNextVersion(page, 3, { name: "a master 2.wav", mimeType: "audio/wav", buffer: wav(2) }, a);
  const again = page.getByRole("dialog", { name: `Upload v3 of ${a}` });
  await expect(again).toContainText("J.M. approved v1, and it's in the delivery. What is a master 2.wav?");
  await expect(again.getByRole("radio", { name: /^The file to deliver instead of v1/ })).toHaveAccessibleName(/It stays out of review\.$/);
  await again.getByRole("button", { name: "Cancel" }).click();
  expect(versionsOfA()).toBe("1:-,2:1");

  // Withdraw ends it: Release files again.
  await page.getByRole("link", { name: "View delivery", exact: true }).click();
  await page.getByRole("button", { name: "Withdraw…" }).click();
  await page.getByRole("dialog", { name: /Withdraw the delivery/ }).getByRole("button", { name: "Withdraw delivery" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Release files" })).toBeVisible();
  expect(adminSql(`select count(*) from public.deliveries where project_id = '${projectId}' and withdrawn_at is not null`)).toBe("1");
  // It says it happened (#584), not a blank form.
  await expect(page.getByTestId("withdrawn-delivery")).toHaveText(
    /^Withdrawn .+ by you\. J\.M\. can't download the files any more; 1001 downloads happened before that\. Release again below when you're ready\.$/,
  );
  // The withdrawn delivery is now an earlier one, with its download (#360).
  const earlier = page.getByRole("region", { name: "Earlier deliveries" }).getByTestId("earlier-delivery");
  await expect(earlier).toHaveCount(1);
  await expect(earlier).toContainText("Released by you · Free download · 2 tracks");
  await expect(earlier).toContainText(/Withdrawn .+ by you/);
  await earlier.getByText("1001 downloads").click();
  await expect(earlier.getByTestId("download-file").nth(0)).toContainText("J.M.guest");
});

test("file details follow the picked version and stay on the delivery (#946)", async ({ page }) => {
  const { a, projectId, trackA } = await setUp(page);
  // v1 is the 24-bit master and approved; v2 an MP3 bounce. B's header gave nothing but its format.
  adminSql(`
    update public.versions set original_filename = 'master 24.wav', sample_rate = 48000, channels = 2, source_sample_format = 'int', source_bits = 24
      where track_id = '${trackA}' and version_number = 1;
    update public.versions set original_filename = 'bounce.mp3', mime_type = 'audio/mpeg', sample_rate = 44100, channels = 2, bit_rate_kbps = 320
      where track_id = '${trackA}' and version_number = 2;`);
  await page.goto(`/projects/${projectId}/delivery`);
  const tracks = page.getByTestId("release-track");
  const first = tracks.nth(0);
  await expect(first.getByTestId("release-file-name")).toHaveText("master 24.wav");
  await expect(first.getByTestId("file-info")).toHaveText("WAV · 48 kHz · 24-bit · Stereo");
  await expect(tracks.nth(1).getByTestId("file-info")).toHaveText("WAV");

  const v2 = adminSql(`select id from public.versions where track_id = '${trackA}' and version_number = 2`);
  await first.getByRole("combobox", { name: a }).selectOption(v2);
  await expect(first.getByTestId("release-file-name")).toHaveText("bounce.mp3");
  await expect(first.getByTestId("file-info")).toHaveText("MP3 · 44.1 kHz · 320 kbps · Stereo");

  await page.getByRole("radio", { name: /Free download/ }).check();
  await page.getByRole("button", { name: "Release files" }).click();
  const delivered = page.getByRole("region", { name: "Released" }).getByTestId("download-file");
  await expect(delivered.nth(0)).toContainText("bounce.mp3");
  await expect(delivered.nth(0).getByTestId("file-info")).toHaveText("MP3 · 44.1 kHz · 320 kbps · Stereo");
  await expect(delivered.nth(1).getByTestId("file-info")).toHaveText("WAV");
});

test("who played the picked version, or for a delivery render the approved one (#988)", async ({ page }) => {
  const { a, projectId, trackA } = await setUp(page);
  await page.goto(`/projects/${projectId}/delivery`);
  const tracks = page.getByTestId("release-track");
  const played = tracks.nth(0).getByTestId("release-played");
  await expect(tracks).toHaveCount(2);
  // Never shared: nobody could have played it.
  await expect(page.getByTestId("release-played")).toHaveCount(0);

  // Shared; J.M. played v1, the approved one, and nothing else. v3 is a delivery render of it.
  await adminAddVersion(DEV, trackA, 3);
  const client = crypto.randomUUID();
  adminSql(`
    insert into public.share_links (project_id, token, created_by)
      select id, 'e2e988_${client}', created_by from public.projects where id = '${projectId}';
    insert into auth.users (id, is_anonymous, raw_user_meta_data) values ('${client}', true, '{"display_name": "J.M."}');
    update public.versions set duration_ms = 6000 where track_id = '${trackA}';
    insert into public.version_plays (version_id, user_id, heard_ms)
      select id, '${client}', 6000 from public.versions where track_id = '${trackA}' and version_number = 1;
    update public.versions set delivers_for_version_id = (select id from public.versions where track_id = '${trackA}' and version_number = 1)
      where track_id = '${trackA}' and version_number = 3;`);
  await page.reload();
  const pick = tracks.nth(0).getByRole("combobox", { name: a });
  const id = (n: number) => adminSql(`select id from public.versions where track_id = '${trackA}' and version_number = ${n}`);
  await expect(pick).toHaveValue(id(3));
  await expect(played).toHaveText("v1 played by J.M.");
  await pick.selectOption(id(1));
  await expect(played).toHaveText("Played by J.M.");
  await pick.selectOption(id(2));
  await expect(played).toHaveText("Not played");
  await expect(tracks.nth(1).getByTestId("release-played")).toHaveText("Not played");

  // It informs, never blocks.
  await page.getByRole("radio", { name: /Free download/ }).check();
  await page.getByRole("button", { name: "Release files" }).click();
  await expect(page.getByRole("region", { name: "Released" }).getByTestId("download-file")).toHaveCount(2);
});

test("tamper: another studio can't release a project's files through the Server Action", async ({ page, browser }) => {
  const { projectId, trackA, trackB } = await setUp(page);
  await page.goto(`/projects/${projectId}/delivery`);
  await page.getByRole("radio", { name: /Require payment/ }).check();
  // Captured from the studio's form (never sent), then replayed.
  const call = await captureAction(page, () => page.getByRole("button", { name: "Release files" }).click());
  const versions = [trackA, trackB].map((t) => ({
    trackId: t,
    versionId: adminSql(`select current_version_id from public.tracks where id = '${t}'`),
  }));
  const args = [{ projectId, payment: "required", versions }];
  const other = await browser.newPage();
  await signIn(other, DEV2);
  expect(await replayAction(other.request, call, args)).toEqual({ ok: false, error: "You can't release this project's files." });
  expect(adminSql(`select count(*) from public.deliveries where project_id = '${projectId}'`)).toBe("0");
  // Positive control: the studio's own session releases with the same call.
  expect(await replayAction(page.request, call, args)).toEqual({ ok: true });
  expect(adminSql(`select payment from public.deliveries where project_id = '${projectId}'`)).toBe("required");
  await other.close();
});

/** setUp's album, released free with A's v2 and B's v1, on its project page. */
async function setUpReleased(page: Page) {
  const album = await setUp(page);
  const current = (id: string) => adminSql(`select current_version_id from public.tracks where id = '${id}'`);
  const versions = [album.trackA, album.trackB].map((id) => ({ track_id: id, version_id: current(id) }));
  const r = await userRpc(page, "release_delivery", { p_project_id: album.projectId, p_payment: "free", p_versions: versions });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  await page.goto(`/projects/${album.projectId}`);
  return { ...album, title: adminSql(`select title from public.projects where id = '${album.projectId}'`) };
}

test("delete a released project from its dialog: withdrawn first, and a failed delete says so (#934)", { tag: "@webkit" }, async ({ page }) => {
  const { projectId, title } = await setUpReleased(page);
  const active = () =>
    adminSql(`select count(*) from public.deliveries where project_id = '${projectId}' and withdrawn_at is null and replaced_by is null`);
  await projectMenu(page, "Delete project…");
  const dialog = page.getByRole("dialog", { name: `Delete ${title}?` });
  const counts = dialog.getByTestId("delete-counts");
  await expect(counts).toContainText("1 delivery");
  await expect(counts).toContainText("withdrawn first; your client can't download the files");
  // Opening it withdraws nothing.
  expect(active()).toBe("1");

  // The database refuses this project's delete, after the delivery's own rule let it through.
  const name = `e2e934_${projectId.replaceAll("-", "")}`;
  adminSql(`
    create function private.${name}() returns trigger language plpgsql as $f$ begin raise exception 'e2e #934'; end $f$;
    create trigger ${name} after delete on public.projects for each row when (old.id = '${projectId}') execute function private.${name}();`);
  const field = dialog.getByLabel(/^Type .* to confirm$/);
  const confirm = dialog.getByRole("button", { name: "Delete project" });
  try {
    await field.fill(title);
    await confirm.click();
    await expect(dialog.getByText("The delivery is withdrawn, but the project wasn't deleted. Try again.")).toBeVisible();
    await expect(field).toBeFocused();
    // True, and the dialog no longer lists it.
    expect(active()).toBe("0");
    await expect(counts).not.toContainText("delivery");
    await expect(counts).toContainText("2 tracks");
  } finally {
    adminSql(`drop trigger ${name} on public.projects; drop function private.${name}();`);
  }
  await confirm.click();
  await expect(page).toHaveURL("/projects");
  await expect(page.getByText(`Deleted ${title}.`, { exact: true })).toBeVisible();
  expect(adminSql(`select count(*) from public.projects where id = '${projectId}'`)).toBe("0");
});

test("delete a project released after its page loaded: refused until the dialog lists the delivery (#934)", async ({ page }) => {
  const { projectId, title } = await setUpReleased(page);
  adminSql(`update public.deliveries set withdrawn_at = now(), withdrawn_by = released_by where project_id = '${projectId}'`);
  await page.reload();
  await projectMenu(page, "Delete project…");
  const dialog = page.getByRole("dialog", { name: `Delete ${title}?` });
  const counts = dialog.getByTestId("delete-counts");
  // No delivery out: the dialog as it always was.
  await expect(counts).toContainText("2 tracks");
  await expect(counts).not.toContainText("delivery");

  adminSql(`update public.deliveries set withdrawn_at = null, withdrawn_by = null where project_id = '${projectId}'`);
  await dialog.getByLabel(/^Type .* to confirm$/).fill(title);
  await dialog.getByRole("button", { name: "Delete project" }).click();
  await expect(dialog.getByText("Files were released since you opened this. Check the list above, then delete again.")).toBeVisible();
  await expect(counts).toContainText("1 delivery");
  // One confirm withdraws and deletes.
  await dialog.getByRole("button", { name: "Delete project" }).click();
  await expect(page).toHaveURL("/projects");
  expect(adminSql(`select count(*) from public.projects where id = '${projectId}'`)).toBe("0");
});

test("a delivered track or version isn't deleted: the refusal links to the Delivery page (#934)", async ({ page }) => {
  const { a, projectId, trackA } = await setUpReleased(page);
  const refusal = "The released delivery lists this. Withdraw or replace the delivery first.";
  await page.goto(`/projects/${projectId}?track=${trackA}`);
  await page.getByRole("button", { name: `Actions for ${a}` }).click();
  await page.getByRole("menuitem", { name: "Manage versions…" }).click();
  await page.getByRole("dialog", { name: `Versions of ${a}` }).getByRole("button", { name: "Delete v2", exact: true }).click();
  const version = page.getByRole("dialog", { name: "Delete v2?" });
  await version.getByRole("button", { name: "Delete v2" }).click();
  await expect(version.getByText(refusal)).toBeVisible();
  await expect(version.getByRole("link", { name: "View delivery" })).toHaveAttribute("href", `/projects/${projectId}/delivery`);

  await page.reload();
  await page.getByRole("button", { name: `Actions for ${a}` }).click();
  await page.getByRole("menuitem", { name: "Delete track…" }).click();
  const track = page.getByRole("dialog", { name: `Delete ${a}?` });
  await track.getByLabel(/^Type .* to confirm$/).fill(a);
  await track.getByRole("button", { name: "Delete track" }).click();
  await expect(track.getByText(refusal)).toBeVisible();
  await track.getByRole("link", { name: "View delivery" }).click();
  await expect(page).toHaveURL(`/projects/${projectId}/delivery`);
  await expect(page.getByRole("heading", { level: 1, name: "Delivery" })).toBeVisible();
});

test("tamper: another studio can't withdraw a delivery by deleting its project (#934)", async ({ page, browser }) => {
  const { projectId, title } = await setUpReleased(page);
  await projectMenu(page, "Delete project…");
  const dialog = page.getByRole("dialog", { name: `Delete ${title}?` });
  await dialog.getByLabel(/^Type .* to confirm$/).fill(title);
  // Captured from the studio's dialog (never sent), then replayed.
  const call = await captureAction(page, () => dialog.getByRole("button", { name: "Delete project" }).click());
  const deliveryId = adminSql(`select id from public.deliveries where project_id = '${projectId}'`);
  const other = await browser.newPage();
  await signIn(other, DEV2);
  expect(await replayAction(other.request, call, [{ projectId, deliveryId }])).toEqual({
    ok: false,
    error: "You can't delete this project. It may already be deleted.",
  });
  expect(adminSql(`select withdrawn_at is null from public.deliveries where id = '${deliveryId}'`)).toBe("t");
  await other.close();
  // Positive control: the studio's own session deletes with the same call.
  expect(await replayAction(page.request, call, [{ projectId, deliveryId }])).toEqual({ ok: true, title });
});
