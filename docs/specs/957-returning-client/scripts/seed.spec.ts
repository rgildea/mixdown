import { expect, test, type BrowserContext } from "@playwright/test";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { signIn } from "./mailpit";
import { DEV } from "./users";
import { openNewProject } from "./projects";
import { closeShare, createLinkIn, openShare } from "./share";
import { adminSql, decodeSession, localAdmin, sessionRpc } from "./tamper";

// #957 mockups: three projects whose client reviewed, got a reply and a new mix, and hasn't come back yet. Through the
// real app on a fresh local stack. Copy into apps/web/e2e/, run it alone, then take the copy out. Audio: MP3s made by
// docs/specs/920-whose-turn/scripts/audio.sh in /tmp/wt/audio/.
const AUDIO = "/tmp/wt/audio/";
type Ask = { track: number; at: number | null; body: string; reply: string; v2: string };
const PROJECTS: { key: string; title: string; artist: string; client: string; note: string; tracks: string[]; asks: Ask[] }[] = [
  {
    key: "one", title: "Paper Lanterns", artist: "The Hollow Pines", client: "J.M.",
    note: "So close. Glasshouse needs another pass, the rest is there.",
    tracks: ["low_tide_mix2:Low Tide", "paper_lanterns_mix3:Paper Lanterns", "glasshouse_mix2:Glasshouse", "northbound_mix1:Northbound"],
    asks: [{ track: 2, at: 97_000, body: "Love the space on the chorus vocal, but the snare is poking out here.", reply: "Good catch. Snare is down 1.5 dB in the choruses on v2, and the vocal sits a touch further forward.", v2: "salt_mix1" }],
  },
  {
    key: "several", title: "Salt and Iron", artist: "Low Tide Club", client: "K.T.",
    note: "Two to fix, then we're done.",
    tracks: ["salt_mix1:Iron", "low_tide_mix2:Undertow", "coda_mix1:Kelp", "paper_lanterns_mix3:Salt Road"],
    asks: [
      { track: 1, at: 42_000, body: "Can the bass come up in the verse?", reply: "Bass is up 1 dB in both verses on v2.", v2: "northbound_mix1" },
      { track: 3, at: 128_000, body: "The ending cuts off a bit early for me.", reply: "Let the last chord ring four more seconds on v2.", v2: "glasshouse_mix2" },
    ],
  },
  {
    key: "single", title: "Northbound", artist: "The Vales", client: "S.P.", note: "",
    tracks: ["northbound_mix1:Northbound"],
    asks: [{ track: 0, at: 61_000, body: "Guitars are a little loud in the second verse.", reply: "Pulled them back 1 dB on v2.", v2: "coda_mix1" }],
  },
];

test("seed", async ({ page, browser }) => {
  test.setTimeout(500_000);
  await signIn(page, DEV);
  adminSql(`update public.workspaces set name = 'Northside Studio' where id in (select m.workspace_id from public.workspace_members m join auth.users u on u.id = m.user_id where u.email = '${DEV}');`);
  adminSql(`update public.profiles set display_name = 'R.G.' where user_id in (select id from auth.users where email = '${DEV}');`);
  const out: Record<string, unknown> = {};
  const { url, anon } = localAdmin();
  const post = async (ctx: BrowserContext, row: Record<string, unknown>) => {
    const r = await fetch(`${url}/rest/v1/comments`, {
      method: "POST",
      headers: { apikey: anon, Authorization: `Bearer ${decodeSession(await ctx.cookies())!.access_token}`, "content-type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify(row),
    });
    if (!r.ok) throw new Error(await r.text());
    return ((await r.json()) as { id: string }[])[0].id;
  };
  for (const p of PROJECTS) {
    const dir = `/tmp/wt/up/${p.key}`;
    mkdirSync(dir, { recursive: true });
    const files = p.tracks.map((t) => {
      const name = `${t.split(":")[0]}.mp3`;
      copyFileSync(AUDIO + name, `${dir}/${name}`);
      return `${dir}/${name}`;
    });
    const d = await openNewProject(page);
    await d.getByTestId("add-files-input").setInputFiles(files);
    await d.getByLabel("Title", { exact: true }).fill(p.title);
    await d.getByLabel("Artist").fill(p.artist);
    await d.getByLabel(/^Client/).fill(p.client);
    await d.getByRole("button", { name: /^Create project/ }).click();
    await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}/, { timeout: 30_000 });
    const id = page.url().match(/projects\/([0-9a-f-]{36})/)![1];
    const versions = () => adminSql(`select count(*) from public.versions v join public.tracks t on t.id = v.track_id where t.project_id = '${id}' and v.duration_ms is not null;`);
    await expect.poll(versions, { timeout: 90_000 }).toBe(String(p.tracks.length));
    const ids = adminSql(`select id from public.tracks where project_id = '${id}' order by position, created_at;`).split("\n");
    const title = (i: number) => p.tracks[i].split(":")[1];
    ids.forEach((t, i) => adminSql(`update public.tracks set title = '${title(i)}' where id = '${t}'; update public.versions set name = 'Mix 1' where track_id = '${t}';`));

    await page.goto(`/projects/${id}`);
    const panel = await openShare(page);
    await createLinkIn(panel);
    const link = new URL(await panel.getByLabel("Share link").inputValue()).pathname;
    await closeShare(page);

    const ctx = await browser.newContext();
    const c = await ctx.newPage();
    await c.goto(link);
    await c.getByRole("button", { name: "Listen" }).click();
    await expect(c).toHaveURL(/\/review\//);
    const current: Record<string, string> = Object.fromEntries(
      adminSql(`select id || '|' || current_version_id from public.tracks where project_id = '${id}';`).split("\n").map((l) => l.split("|")),
    );
    const asked: string[] = [];
    for (const a of p.asks) asked.push(await post(ctx, { track_id: ids[a.track], version_id: current[ids[a.track]], at_ms: a.at, body: a.body, author_name: p.client }));
    const r = await sessionRpc(await ctx.cookies(), "submit_review", {
      p_project_id: id,
      p_verdicts: ids.map((t, i) => ({ track_id: t, version_id: current[t], verdict: p.asks.some((a) => a.track === i) ? "request_changes" : "approve" })),
      p_note: p.note,
      p_display_name: p.client,
    });
    if (r.status >= 300) throw new Error(JSON.stringify(r));

    // The studio answers and uploads the next mix.
    for (const [i, a] of p.asks.entries()) {
      await post(page.context(), { track_id: ids[a.track], version_id: current[ids[a.track]], parent_id: asked[i], body: a.reply, author_name: "R.G." });
      const before = Number(versions());
      copyFileSync(`${AUDIO}${a.v2}.mp3`, `${dir}/${title(a.track).toLowerCase().replace(" ", "_")}_mix2.mp3`);
      await page.goto(`/projects/${id}?track=${ids[a.track]}`);
      await page.getByRole("button", { name: `Upload v2 of ${title(a.track)}` }).click();
      const up = page.getByRole("dialog", { name: `Upload v2 of ${title(a.track)}` });
      await up.getByTestId("add-files-input").setInputFiles(`${dir}/${title(a.track).toLowerCase().replace(" ", "_")}_mix2.mp3`);
      await up.getByRole("button", { name: "Upload v2" }).click();
      await expect.poll(versions, { timeout: 90_000 }).toBe(String(before + 1));
      adminSql(`update public.versions set name = 'Mix 2' where track_id = '${ids[a.track]}' and version_number = 2;`);
    }
    await ctx.storageState({ path: `/tmp/wt/client-${p.key}.json` });
    out[p.key] = { id, link, client: p.client, tracks: ids.map((t, i) => ({ id: t, title: title(i) })), waiting: p.asks.map((a) => a.track) };
    writeFileSync("/tmp/wt/paths.json", JSON.stringify(out, null, 1));
    await ctx.close();
  }
  writeFileSync("/tmp/wt/state.json", JSON.stringify(await page.context().storageState()));
});
