// Helpers for "malicious client" tests: Server Actions are public endpoints, so the server must
// reject tampered arguments. Next sends action arguments as a JSON array (text/plain).
import { execFileSync } from "node:child_process";
import path from "node:path";
import { expect } from "@playwright/test";
import type { APIRequestContext, BrowserContext, Locator, Page, Route } from "@playwright/test";

type Args = Record<string, unknown>;

/** Rewrites the first-argument object of matching Server Action calls made by `page`. */
export async function tamperAction(page: Page, matches: (a: Args) => boolean, mutate: (a: Args) => Args) {
  await page.route("**/*", async (route) => {
    const req = route.request();
    if (req.method() !== "POST" || !req.headers()["next-action"]) return route.fallback();
    let args: unknown;
    try {
      args = JSON.parse(req.postData() ?? "");
    } catch {
      return route.fallback();
    }
    if (Array.isArray(args) && args[0] && typeof args[0] === "object" && matches(args[0] as Args)) {
      return route.continue({ postData: JSON.stringify([mutate(args[0] as Args), ...args.slice(1)]) });
    }
    return route.fallback();
  });
}

/** A Server Action request the page made, to replay with other arguments or another session. */
export type ActionCall = { url: string; headers: Record<string, string> };

/**
 * Runs `trigger` (a UI step that calls a Server Action) and aborts that call instead of sending it, so nothing changes.
 * Returns the call, for `replayAction`. The UI then shows its "couldn't reach the server" message. It takes the FIRST
 * Server Action the page calls once it starts, so wait until nothing else on the page (an upload's createUploadUrl or
 * finishUpload) can call one before `trigger` (#498), or pass `body` to take only the call whose body matches.
 */
export async function captureAction(page: Page, trigger: () => Promise<unknown>, opts: { body?: RegExp } = {}): Promise<ActionCall> {
  let call: ActionCall | null = null;
  const handler = async (route: Route) => {
    const req = route.request();
    if (call || req.method() !== "POST" || !req.headers()["next-action"]) return route.fallback();
    // Another action the step also calls (e.g. Cancel's cancelUpload beside deleteTracks) goes through.
    if (opts.body && !opts.body.test(req.postData() ?? "")) return route.fallback();
    call = { url: req.url(), headers: req.headers() };
    return route.abort();
  };
  await page.route("**/*", handler);
  await trigger();
  await expect.poll(() => call !== null, { message: "the step called no Server Action" }).toBe(true);
  await page.unroute("**/*", handler);
  return call!;
}

/**
 * Calls a captured Server Action with `args` and the session of `request` (a page's or a context's), as a tampering
 * browser could. Returns what the action returned, read from the response's RSC payload.
 */
export async function replayAction(request: APIRequestContext, call: ActionCall, args: unknown[]): Promise<unknown> {
  const res = await post(request, call, args);
  const text = await res.text();
  // Row 0 is `{"a":"$@<row>", ...}`: the action's result is that row (a plain value is inlined).
  const rows = new Map(
    text.split("\n").flatMap((line) => {
      const m = /^([0-9a-f]+):(.*)$/.exec(line);
      return m ? [[m[1], m[2]] as const] : [];
    }),
  );
  const head = rows.get("0");
  if (!head) throw new Error(`no action result (HTTP ${res.status()}): ${text.slice(0, 200)}`);
  const a = (JSON.parse(head) as { a: unknown }).a;
  if (typeof a === "string" && a.startsWith("$@")) return JSON.parse(rows.get(a.slice(2))!);
  return a;
}

/** Posts a captured action call with `args` and the session of `request` (not the capturing page's cookies). */
function post(request: APIRequestContext, call: ActionCall, args: unknown[]) {
  const headers = Object.fromEntries(
    Object.entries(call.headers).filter(([k]) => !["cookie", "content-length"].includes(k.toLowerCase())),
  );
  return request.post(call.url, { headers, data: JSON.stringify(args) });
}

/**
 * Replays `call` as if from another site (CSRF) and expects Next's Origin check to refuse it: HTTP 500 and an error
 * row ("Invalid Server Actions request.", which a production build redacts) instead of the action's result. Pair it with
 * the same call from our own origin working, so the Origin is what was refused.
 */
export async function expectOriginRefused(request: APIRequestContext, call: ActionCall, args: unknown[]) {
  const res = await post(request, { ...call, headers: { ...call.headers, origin: "https://evil.example" } }, args);
  expect(res.status()).toBe(500);
  const text = await res.text();
  const head = JSON.parse(/^0:(.*)$/m.exec(text)![1]) as { a: string; b: string };
  const error = new RegExp(`^${head.a.slice(2)}:E(.*)$`, "m").exec(text);
  expect(error, "the action's result is an error").not.toBeNull();
  if (head.b === "development") expect(JSON.parse(error![1]).message).toBe("Invalid Server Actions request.");
}

/**
 * The same call posted to `url`: a page the replaying session may load, whose code uses the action (Next answers an
 * action posted to a page that doesn't use it with `{}`, and the proxy sends a client away from a studio page).
 */
export const postedTo = (call: ActionCall, url: string): ActionCall => ({ ...call, url });

/** Records the Server Action calls `page` makes (sent as usual), newest last, for `replayAction`. */
export function recordActions(page: Page): ActionCall[] {
  const calls: ActionCall[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.headers()["next-action"]) calls.push({ url: r.url(), headers: r.headers() });
  });
  return calls;
}

/**
 * The change and delete Server Actions, captured from `page`'s own comment `mine` (edited and deleted in the UI, but
 * never sent). Reloads the page after, which clears the "couldn't reach the server" messages.
 */
export async function commentActionCalls(page: Page, mine: Locator) {
  const change = await captureAction(page, async () => {
    await mine.getByRole("button", { name: "Edit" }).click();
    await mine.getByLabel("Comment text").fill("captured, never sent");
    await mine.getByRole("button", { name: "Save" }).click();
  });
  await page.reload();
  const remove = await captureAction(page, async () => {
    await mine.getByRole("button", { name: "Delete" }).click();
    await mine.getByRole("button", { name: "Delete" }).click(); // the confirm strip's button
  });
  await page.reload();
  return { change, remove };
}

export const isCreateUploadUrl = (a: Args) => "filename" in a && !("key" in a);
export const isFinishUpload = (a: Args) => "key" in a && !("resend" in a);
/** The automatic retry's same-key re-sign of a failed upload PUT (#21). */
export const isResignUpload = (a: Args) => "key" in a && "resend" in a;

let admin: { url: string; key: string; anon: string } | undefined;
export function localAdmin() {
  if (admin) return admin;
  const status = JSON.parse(
    execFileSync("npx", ["supabase", "status", "-o", "json"], {
      cwd: path.resolve(__dirname, "../../.."),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }),
  );
  if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(status.API_URL)) throw new Error("not local");
  return (admin = { url: status.API_URL, key: status.SERVICE_ROLE_KEY, anon: status.ANON_KEY });
}

/** Creates a single (a project and its one track) in `email`'s workspace with admin rights (test setup only). Returns ids. */
export async function adminCreateTrack(email: string, title: string) {
  const { url, key } = localAdmin();
  const h = { apikey: key, Authorization: `Bearer ${key}`, "content-type": "application/json" };
  const users = (await (await fetch(`${url}/auth/v1/admin/users?per_page=1000`, { headers: h })).json()) as {
    users: { id: string; email: string }[];
  };
  const user = users.users.find((u) => u.email === email);
  if (!user) throw new Error(`no local user ${email}`);
  const [member] = (await (
    await fetch(`${url}/rest/v1/workspace_members?select=workspace_id&user_id=eq.${user.id}`, { headers: h })
  ).json()) as { workspace_id: string }[];
  const [project] = (await (
    await fetch(`${url}/rest/v1/projects?select=id`, {
      method: "POST",
      headers: { ...h, Prefer: "return=representation" },
      body: JSON.stringify({ workspace_id: member.workspace_id, created_by: user.id, title }),
    })
  ).json()) as { id: string }[];
  const [track] = (await (
    await fetch(`${url}/rest/v1/tracks?select=id,workspace_id,project_id`, {
      method: "POST",
      headers: { ...h, Prefer: "return=representation" },
      body: JSON.stringify({ workspace_id: member.workspace_id, created_by: user.id, title, project_id: project.id }),
    })
  ).json()) as { id: string; workspace_id: string; project_id: string }[];
  return track;
}

/** Adds a track with no mix yet to an existing project of `email`'s workspace (test setup only). Returns its id. */
export async function adminAddTrack(email: string, projectId: string, title: string) {
  const { url, key } = localAdmin();
  const h = { apikey: key, Authorization: `Bearer ${key}`, "content-type": "application/json" };
  const users = (await (await fetch(`${url}/auth/v1/admin/users?per_page=1000`, { headers: h })).json()) as {
    users: { id: string; email: string }[];
  };
  const user = users.users.find((u) => u.email === email);
  if (!user) throw new Error(`no local user ${email}`);
  const [project] = (await (await fetch(`${url}/rest/v1/projects?select=workspace_id&id=eq.${projectId}`, { headers: h })).json()) as {
    workspace_id: string;
  }[];
  const [track] = (await (
    await fetch(`${url}/rest/v1/tracks?select=id`, {
      method: "POST",
      headers: { ...h, Prefer: "return=representation" },
      body: JSON.stringify({ workspace_id: project.workspace_id, created_by: user.id, title, project_id: projectId }),
    })
  ).json()) as { id: string }[];
  return track.id;
}

/** Every track of a project with its position, in track order (admin view; test assertions only). */
export async function adminProjectTracks(projectId: string) {
  const { url, key } = localAdmin();
  const res = await fetch(`${url}/rest/v1/tracks?select=id,title,position&project_id=eq.${projectId}&order=position,created_at`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  return (await res.json()) as { id: string; title: string; position: number }[];
}

/** Number of tracks with this exact title (admin view). */
export async function adminCountTracks(title: string) {
  const { url, key } = localAdmin();
  const rows = (await (
    await fetch(`${url}/rest/v1/tracks?select=id&title=eq.${encodeURIComponent(title)}`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    })
  ).json()) as unknown[];
  return rows.length;
}

/** Local auth API base URL and the PUBLIC anon key: what any attacker has. */
export function publicAuth() {
  const { url, anon } = localAdmin();
  return { auth: `${url}/auth/v1`, anon };
}

/** How Ryan invites (scripts/invite.mjs): allowlist AND create the account in one step. */
export async function adminInviteAndCreate(email: string) {
  await adminInvite(email);
  const { url, key } = localAdmin();
  const res = await fetch(`${url}/auth/v1/admin/users`, {
    method: "POST",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ email, email_confirm: true }),
  });
  if (!res.ok) throw new Error(`create failed: ${res.status} ${await res.text()}`);
}

/** Whether any account (anonymous or not) exists with this email. */
export async function adminUserExists(email: string) {
  const { url, key } = localAdmin();
  const res = await fetch(`${url}/auth/v1/admin/users?per_page=1000`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  const { users } = (await res.json()) as { users: { email?: string }[] };
  return users.some((u) => u.email?.toLowerCase() === email.toLowerCase());
}

/** Adds an email to the invite allowlist only (service-role RPC; test setup only). */
export async function adminInvite(email: string) {
  const { url, key } = localAdmin();
  const res = await fetch(`${url}/rest/v1/rpc/invite_user`, {
    method: "POST",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ email }),
  });
  if (!res.ok) throw new Error(`invite failed: ${res.status} ${await res.text()}`);
}

/**
 * Anonymous users in the whole database (admin view). A GLOBAL count: other workers change it, so use it
 * only in *.serial.spec.ts, which runs alone after the parallel tests (playwright.config.ts).
 */
export async function adminAnonymousUserCount() {
  const { url, key } = localAdmin();
  const res = await fetch(`${url}/auth/v1/admin/users?per_page=1000`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  const { users } = (await res.json()) as { users: { is_anonymous?: boolean }[] };
  // One page only: past 1000 users a count could miss new ones, so fail loudly instead of proving nothing.
  if (users.length >= 1000) throw new Error("More than 1000 local users: run `npm run db:reset` first");
  return users.filter((u) => u.is_anonymous).length;
}

/** Number of client grants on a project (admin view; test assertions only). */
export async function adminGrantCount(projectId: string) {
  const { url, key } = localAdmin();
  const res = await fetch(`${url}/rest/v1/project_access?select=user_id&project_id=eq.${projectId}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  return ((await res.json()) as unknown[]).length;
}

/** Number of ACTIVE share links on a project (admin view; test assertions only). */
export async function adminActiveLinkCount(projectId: string) {
  const { url, key } = localAdmin();
  const res = await fetch(`${url}/rest/v1/share_links?select=id&project_id=eq.${projectId}&revoked_at=is.null`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  return ((await res.json()) as unknown[]).length;
}

/** The token of a project's active share link (admin view; test setup only, #445). */
export async function adminShareToken(projectId: string) {
  const { url, key } = localAdmin();
  const res = await fetch(`${url}/rest/v1/share_links?select=token&project_id=eq.${projectId}&revoked_at=is.null`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  const [link] = (await res.json()) as { token: string }[];
  if (!link) throw new Error(`no active share link on ${projectId}`);
  return link.token;
}

/**
 * Sets what clients get before release (#427) past set_client_access's checks (test setup only): `open` for the specs
 * of the client's Download (#92), now that new projects are Listen only.
 */
export async function adminSetClientAccess(projectId: string, access: "listen" | "open" | "preview", paid = false) {
  const { url, key } = localAdmin();
  const res = await fetch(`${url}/rest/v1/projects?id=eq.${projectId}`, {
    method: "PATCH",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ client_access: access, payment_required: paid }),
  });
  if (!res.ok) throw new Error(`adminSetClientAccess: ${res.status} ${await res.text()}`);
}

/** The stored duration, peaks, loudness and loudness stats of a track's v1 mix (admin view; test assertions only). */
/** The version's file info (#505) as stored, read past RLS. */
export async function adminVersionFileInfo(trackId: string) {
  const { url, key } = localAdmin();
  const res = await fetch(
    `${url}/rest/v1/versions?select=sample_rate,channels,source_sample_format,source_bits,bit_rate_kbps&track_id=eq.${trackId}`,
    { headers: { apikey: key, Authorization: `Bearer ${key}` } },
  );
  const [row] = (await res.json()) as {
    sample_rate: number | null;
    channels: number | null;
    source_sample_format: string | null;
    source_bits: number | null;
    bit_rate_kbps: number | null;
  }[];
  return row;
}

export async function adminVersionWaveform(trackId: string) {
  const { url, key } = localAdmin();
  const res = await fetch(`${url}/rest/v1/versions?select=duration_ms,peaks,loudness,integrated_lufs,sample_peak_dbfs&track_id=eq.${trackId}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  const [row] = (await res.json()) as {
    duration_ms: number | null;
    peaks: number[] | null;
    loudness: number[] | null;
    integrated_lufs: number | null;
    sample_peak_dbfs: number | null;
  }[];
  return row;
}

/** The stored SHA-256 of each of a track's versions, oldest first (admin view; test assertions only, #170). */
export async function adminVersionSha256(trackId: string) {
  const { url, key } = localAdmin();
  const res = await fetch(`${url}/rest/v1/versions?select=version_number,sha256&track_id=eq.${trackId}&order=version_number`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
  return (await res.json()) as { version_number: number; sha256: string | null }[];
}

/**
 * When each user last had a magic link made, in this worker. Supabase allows one per user per second and counts the ones
 * `adminAddVersion` mints, so `requestMagicLink` waits on this, whichever came last (#911).
 */
export const lastMagicLink = new Map<string, number>();

/**
 * Adds the next version of a track as `email`, as a concurrent upload would (test setup only). It goes through the
 * member's own session (a magic link minted and verified here), not the service role: the version-number trigger
 * checks membership with no bypass (#138). `n`, when given, must be the track's next number (a guard on the test).
 */
export async function adminAddVersion(email: string, trackId: string, n?: number) {
  const { url, key, anon } = localAdmin();
  const h = { apikey: key, Authorization: `Bearer ${key}`, "content-type": "application/json" };
  const [track] = (await (await fetch(`${url}/rest/v1/tracks?select=next_version_number,workspace_id&id=eq.${trackId}`, { headers: h })).json()) as {
    next_version_number: number;
    workspace_id: string;
  }[];
  if (!track) throw new Error(`no track ${trackId}`);
  const next = track.next_version_number;
  if (n !== undefined && n !== next) throw new Error(`adminAddVersion: v${n} asked, but the track's next is v${next}`);
  const link = (await (
    await fetch(`${url}/auth/v1/admin/generate_link`, { method: "POST", headers: h, body: JSON.stringify({ type: "magiclink", email }) })
  ).json()) as { hashed_token?: string };
  lastMagicLink.set(email, Date.now());
  if (!link.hashed_token) throw new Error(`no magic link for ${email}`);
  const session = (await (
    await fetch(`${url}/auth/v1/verify`, {
      method: "POST",
      headers: { apikey: anon, "content-type": "application/json" },
      body: JSON.stringify({ type: "magiclink", token_hash: link.hashed_token }),
    })
  ).json()) as { access_token?: string };
  if (!session.access_token) throw new Error(`couldn't sign in ${email}`);
  const as = { apikey: anon, Authorization: `Bearer ${session.access_token}`, "content-type": "application/json" };
  // As the app does (ADR 0027, #573): the key in the track's own folder, its room reserved before the insert.
  const objectKey = `${track.workspace_id}/${trackId}/v${next}-${crypto.randomUUID()}.wav`;
  const reserved = await fetch(`${url}/rest/v1/rpc/reserve_storage`, {
    method: "POST",
    headers: as,
    body: JSON.stringify({ p_items: [{ key: objectKey, size: 10 }] }),
  });
  if (!reserved.ok) throw new Error(`reserve failed: ${reserved.status} ${await reserved.text()}`);
  const res = await fetch(`${url}/rest/v1/versions`, {
    method: "POST",
    headers: as,
    body: JSON.stringify({
      track_id: trackId, version_number: next, object_key: objectKey,
      original_filename: "concurrent.wav", name: "concurrent", mime_type: "audio/wav", size_bytes: 10,
    }),
  });
  if (!res.ok) throw new Error(`add version failed: ${res.status} ${await res.text()}`);
  return next;
}

/**
 * The user id of the Supabase session a browser context holds, or null. Reads the `sb-…-auth-token`
 * cookie (possibly chunked as `.0`, `.1`, …, possibly `base64-` encoded). Scoped to one browser, so
 * it stays correct while other workers create users in parallel (#163).
 */
export async function sessionUserId(ctx: BrowserContext): Promise<string | null> {
  return decodeSession(await ctx.cookies())?.user?.id ?? null;
}

/** The Supabase session stored in a browser's `sb-…-auth-token` cookie(s), or null. */
export function decodeSession(cookies: { name: string; value: string }[]) {
  const parts = cookies
    .map((c) => ({ c, m: /^sb-.+-auth-token(?:\.(\d+))?$/.exec(c.name) }))
    .filter((x) => x.m)
    .sort((a, b) => Number(a.m![1] ?? 0) - Number(b.m![1] ?? 0));
  if (!parts.length) return null;
  let raw = parts.map((x) => x.c.value).join("");
  if (raw.startsWith("base64-")) raw = Buffer.from(raw.slice(7), "base64url").toString();
  return JSON.parse(raw) as { access_token?: string; user?: { id?: string } };
}

/** Whether Supabase Auth still accepts this session (a sign-out ends all of a user's sessions). */
export async function sessionIsLive(cookies: { name: string; value: string }[]) {
  const token = decodeSession(cookies)?.access_token;
  if (!token) return false;
  const { url, anon } = localAdmin();
  const res = await fetch(`${url}/auth/v1/user`, { headers: { apikey: anon, Authorization: `Bearer ${token}` } });
  return res.ok;
}

/** The users holding a client grant on a project, with whether each is anonymous (admin view; assertions only). */
export async function adminProjectGrants(projectId: string) {
  const { url, key } = localAdmin();
  const h = { apikey: key, Authorization: `Bearer ${key}` };
  const rows = (await (await fetch(`${url}/rest/v1/project_access?select=user_id&project_id=eq.${projectId}`, { headers: h })).json()) as {
    user_id: string;
  }[];
  return Promise.all(
    rows.map(async ({ user_id }) => {
      const u = (await (await fetch(`${url}/auth/v1/admin/users/${user_id}`, { headers: h })).json()) as { is_anonymous?: boolean };
      return { userId: user_id, anonymous: !!u.is_anonymous };
    }),
  );
}

/** Deletes one user (test setup only), e.g. to simulate a cleanup job removing an anonymous client. */
export async function adminDeleteUser(id: string) {
  const { url, key } = localAdmin();
  const del = await fetch(`${url}/auth/v1/admin/users/${id}`, { method: "DELETE", headers: { apikey: key, Authorization: `Bearer ${key}` } });
  if (!del.ok) throw new Error(`delete failed: ${del.status}`);
}

/** Every version's loudness numbers, oldest first (#91: what matchGains reads). */
export async function adminVersionLoudness(trackId: string) {
  const { url, key } = localAdmin();
  const res = await fetch(
    `${url}/rest/v1/versions?select=id,version_number,integrated_lufs,sample_peak_dbfs,true_peak_dbtp&track_id=eq.${trackId}&order=version_number`,
    { headers: { apikey: key, Authorization: `Bearer ${key}` } },
  );
  return (await res.json()) as {
    id: string;
    version_number: number;
    integrated_lufs: number | null;
    sample_peak_dbfs: number | null;
    true_peak_dbtp: number | null;
  }[];
}

/**
 * Runs SQL as the local database's superuser (test setup only), for tables the API doesn't expose (the email
 * outbox, ADR 0014). The local stack's container is `supabase_db_<project_id>` (supabase/config.toml).
 */
export function adminSql(sql: string): string {
  return execFileSync("docker", ["exec", "-i", "supabase_db_mixdown", "psql", "-U", "postgres", "-tA", "-v", "ON_ERROR_STOP=1"], {
    input: sql,
    encoding: "utf8",
  }).trim();
}

/** Calls a database function through the public REST API with a browser's own session, as a tampering client could. */
export async function sessionRpc(cookies: { name: string; value: string }[], fn: string, args: Record<string, unknown>) {
  const token = decodeSession(cookies)?.access_token;
  if (!token) throw new Error("no session in these cookies");
  const { url, anon } = localAdmin();
  const res = await fetch(`${url}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: anon, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as { code?: string } | null };
}

/**
 * Calls a database function through the raw API as the browser's signed-in user (its session cookie), as anyone could
 * with the public anon key: the UI is not a security boundary. Returns the status and the parsed body.
 */
export async function userRpc(page: Page, fn: string, args: Record<string, unknown>): Promise<{ status: number; body: unknown }> {
  const { url, anon } = localAdmin();
  const token = decodeSession(await page.context().cookies())?.access_token;
  if (!token) throw new Error("no session in this browser");
  const res = await fetch(`${url}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: anon, Authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(args),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

/**
 * Runs `act` while every Server Action call from `page` fails as a network error, then expects focus back in `field`
 * with `error` as its description (#690, #752: a failed save hands focus back to the field).
 */
export async function expectFailedSaveRefocuses(page: Page, field: Locator, act: () => Promise<void>, error = "Couldn't reach the server. Try again.") {
  const refuse = (route: Route) => (route.request().headers()["next-action"] ? route.abort() : route.fallback());
  await page.route("**/*", refuse);
  await act();
  await expect(field).toBeFocused();
  await expect(field).toHaveAccessibleDescription(new RegExp(`^${error.replace(/[.?]/g, "\\$&")}`));
  await page.unroute("**/*", refuse);
}

/**
 * Presses `button` while its Server Action is held, checks that it keeps focus and that a second press sends nothing,
 * then fails the call as a network error and expects focus still there and the button ready again (#759). `button` must
 * match its busy label too ("Recording…").
 */
export async function expectFailedSaveKeepsFocus(page: Page, button: Locator) {
  const held: Route[] = [];
  const hold = (route: Route) => {
    if (!route.request().headers()["next-action"]) return route.fallback();
    held.push(route);
  };
  await page.route("**/*", hold);
  await button.click();
  await expect(button).toHaveAttribute("aria-disabled", "true");
  await expect(button).toBeFocused();
  await expect.poll(() => held.length).toBe(1);
  await page.keyboard.press("Enter");
  await held[0].abort();
  await expect(button).not.toHaveAttribute("aria-disabled");
  await expect(button).toBeFocused();
  expect(held, "a press while busy sends nothing").toHaveLength(1);
  await page.unroute("**/*", hold);
}
