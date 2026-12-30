import { expect, type Browser, type BrowserContextOptions, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { signIn } from "./mailpit";
import { adminAddTrack, adminAddVersion, adminCreateTrack, adminSql, decodeSession, localAdmin, sessionRpc } from "./tamper";
import { DEV } from "./users";

// A client who comes back to a new mix (#927), for the desktop and the phone spec. Seeded through the API with each
// person's own session; the mixes have no audio, which these pages don't need.

/** Posts a comment, or a reply under `parent`, as whoever `page` is signed in as. Returns its id. */
export async function postAs(page: Page, name: string, trackId: string, body: string, parent?: string) {
  const { url, anon } = localAdmin();
  const token = decodeSession(await page.context().cookies())?.access_token;
  const versionId = parent
    ? adminSql(`select version_id from public.comments where id = '${parent}'`)
    : adminSql(`select current_version_id from public.tracks where id = '${trackId}'`);
  const res = await fetch(`${url}/rest/v1/comments`, {
    method: "POST",
    headers: { apikey: anon, Authorization: `Bearer ${token}`, "content-type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify({ track_id: trackId, version_id: versionId, body, author_name: name, ...(parent && { parent_id: parent }) }),
  });
  if (!res.ok) throw new Error(`comment failed: ${res.status} ${await res.text()}`);
  return ((await res.json()) as { id: string }[])[0].id;
}

/** The client sends a review: a verdict per track, each on its current version. */
export async function reviewAs(page: Page, projectId: string, verdicts: Record<string, "approve" | "request_changes">) {
  const r = await sessionRpc(await page.context().cookies(), "submit_review", {
    p_project_id: projectId,
    p_verdicts: Object.entries(verdicts).map(([id, verdict]) => ({
      track_id: id,
      version_id: adminSql(`select current_version_id from public.tracks where id = '${id}'`),
      verdict,
    })),
    p_note: null,
    p_display_name: "J.M.",
  });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
}

/** A shared 3-track project with v1 of each, the studio signed in on `page`, and a client past Listen in their own browser. */
export async function sharedAlbum(page: Page, browser: Browser, clientOptions: BrowserContextOptions = {}) {
  await signIn(page, DEV);
  const stamp = Date.now();
  const titles = [`Low Tide ${stamp}`, `Glasshouse ${stamp}`, `Northbound ${stamp}`];
  const first = await adminCreateTrack(DEV, titles[0]);
  const projectId = first.project_id;
  const tracks = [first.id, await adminAddTrack(DEV, projectId, titles[1]), await adminAddTrack(DEV, projectId, titles[2])];
  for (const t of tracks) await adminAddVersion(DEV, t, 1);
  const token = randomBytes(32).toString("base64url");
  adminSql(`insert into public.share_links (project_id, token, created_by) select id, '${token}', created_by from public.projects where id = '${projectId}'`);
  const ctx = await browser.newContext(clientOptions);
  const client = await ctx.newPage();
  await client.goto(`/s/${token}`);
  await client.getByRole("button", { name: "Listen", exact: true }).click();
  await expect(client).toHaveURL(/\/review\//);
  return { projectId, tracks, titles, project: titles[0], sharePath: `/s/${token}`, ctx, client };
}
