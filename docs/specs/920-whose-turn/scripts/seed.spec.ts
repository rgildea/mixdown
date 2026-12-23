import { expect, test } from "@playwright/test";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { signIn } from "./mailpit";
import { DEV } from "./users";
import { openNewProject } from "./projects";
import { closeShare, createLinkIn, openShare } from "./share";
import { adminSql, decodeSession, localAdmin, sessionRpc, userRpc } from "./tamper";

// #920 mockups: one project per stage, through the real app on a fresh local stack. Copy into apps/web/e2e/, run it
// alone, then take the copy out. Audio: MP3s made with ffmpeg's aevalsrc in /tmp/wt/audio/.
const AUDIO = "/tmp/wt/audio/";
const PROJECTS = [
  {
    key: "changes", title: "Paper Lanterns", artist: "The Hollow Pines", client: "J.M.",
    tracks: ["low_tide_mix2:Low Tide", "paper_lanterns_mix3:Paper Lanterns", "glasshouse_mix2:Glasshouse", "northbound_mix1:Northbound", "coda_mix1:Coda"],
  },
  { key: "approved", title: "Glass and Wire", artist: "Ada Vale", client: "A.V.", tracks: ["salt_mix1:Salt", "glasshouse_mix2:Wire", "coda_mix1:Afterglow"] },
  { key: "draft", title: "Harbour Lights", artist: "Marlow Reed", client: "M.R.", tracks: ["northbound_mix1:Harbour Lights", "salt_mix1:Breakwater"] },
  {
    key: "review", title: "Salt and Iron", artist: "Low Tide Club", client: "K.T.",
    tracks: ["salt_mix1:Iron", "low_tide_mix2:Undertow", "coda_mix1:Kelp", "paper_lanterns_mix3:Salt Road"],
  },
  { key: "unopened", title: "Northbound", artist: "The Vales", client: "S.P.", tracks: ["northbound_mix1:Northbound"] },
  { key: "payment", title: "Slow Burn", artist: "Marlow Reed", client: "M.R.", tracks: ["glasshouse_mix2:Slow Burn"] },
  { key: "delivered", title: "Winter Sessions", artist: "The Vales", client: "S.P.", tracks: ["coda_mix1:First Frost", "salt_mix1:Thaw", "low_tide_mix2:Long Night"] },
];

test("seed", async ({ page, browser }) => {
  test.setTimeout(500_000);
  await signIn(page, DEV);
  const out: Record<string, { id: string; tracks: { id: string; title: string }[] }> = existsSync("/tmp/wt/paths.json")
    ? JSON.parse(readFileSync("/tmp/wt/paths.json", "utf8"))
    : {};
  // A second run only makes the projects a first one didn't reach.
  for (const p of PROJECTS.filter((q) => !out[q.key])) {
    mkdirSync(`/tmp/wt/up/${p.key}`, { recursive: true });
    const files = p.tracks.map((t) => {
      const name = `${t.split(":")[0]}.mp3`;
      copyFileSync(AUDIO + name, `/tmp/wt/up/${p.key}/${name}`);
      return `/tmp/wt/up/${p.key}/${name}`;
    });
    const d = await openNewProject(page);
    await d.getByTestId("add-files-input").setInputFiles(files);
    await d.getByLabel("Title", { exact: true }).fill(p.title);
    await d.getByLabel("Artist").fill(p.artist);
    await d.getByLabel(/^Client/).fill(p.client);
    await d.getByRole("button", { name: /^Create project/ }).click();
    await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}/, { timeout: 30_000 });
    const id = page.url().match(/projects\/([0-9a-f-]{36})/)![1];
    await expect
      .poll(() => adminSql(`select count(*) from public.versions v join public.tracks t on t.id = v.track_id where t.project_id = '${id}' and v.duration_ms is not null;`), { timeout: 90_000 })
      .toBe(String(p.tracks.length));
    const ids = adminSql(`select id from public.tracks where project_id = '${id}' order by position, created_at;`).split("\n");
    const title = (i: number) => p.tracks[i].split(":")[1];
    ids.forEach((t, i) => adminSql(`update public.tracks set title = '${title(i)}' where id = '${t}';`));
    out[p.key] = { id, tracks: ids.map((t, i) => ({ id: t, title: title(i) })) };
    writeFileSync("/tmp/wt/paths.json", JSON.stringify(out, null, 1));
    if (p.key === "draft") continue;

    await page.goto(`/projects/${id}`);
    const panel = await openShare(page);
    await createLinkIn(panel);
    const link = new URL(await panel.getByLabel("Share link").inputValue()).pathname;
    await closeShare(page);
    if (p.key === "unopened") continue;

    const ctx = await browser.newContext();
    const c = await ctx.newPage();
    await c.goto(link);
    await c.getByRole("button", { name: "Listen" }).click();
    await expect(c).toHaveURL(/\/review\//);
    const versionOf: Record<string, string> = Object.fromEntries(
      adminSql(`select id || '|' || current_version_id from public.tracks where project_id = '${id}';`).split("\n").map((l) => l.split("|")),
    );
    const cookies = await ctx.cookies();
    const token = decodeSession(cookies)!.access_token;
    const { url, anon } = localAdmin();
    const comment = async (i: number, at: number | null, body: string) => {
      const r = await fetch(`${url}/rest/v1/comments`, {
        method: "POST",
        headers: { apikey: anon, Authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ track_id: ids[i], version_id: versionOf[ids[i]], at_ms: at, body, author_name: p.client }),
      });
      if (!r.ok) throw new Error(await r.text());
    };
    let verdicts: Record<number, string> = {};
    if (p.key === "changes") {
      await comment(0, 31_000, "Intro feels a touch long. Could we get to the vocal sooner?");
      await comment(0, 97_000, "Love the space on the chorus vocal, but the snare is poking out here.");
      await comment(4, null, "Still feels like a rough. Can it have the same reverb as Glasshouse?");
      verdicts = { 0: "request_changes", 1: "approve", 2: "approve", 4: "request_changes" };
    } else if (p.key === "review") verdicts = { 0: "approve", 1: "approve" };
    else p.tracks.forEach((_, i) => (verdicts[i] = "approve"));
    const r = await sessionRpc(cookies, "submit_review", {
      p_project_id: id,
      p_verdicts: Object.entries(verdicts).map(([i, verdict]) => ({ track_id: ids[+i], version_id: versionOf[ids[+i]], verdict })),
      p_note: p.key === "changes" ? "So close. Low Tide and Coda need another pass, the rest is there." : "",
      p_display_name: p.client,
    });
    if (r.status >= 300) throw new Error(JSON.stringify(r));
    await ctx.close();
    if (p.key === "payment" || p.key === "delivered") {
      const rel = await userRpc(page, "release_delivery", {
        p_project_id: id,
        p_payment: p.key === "payment" ? "required" : "free",
        p_versions: ids.map((t) => ({ track_id: t, version_id: versionOf[t] })),
      });
      if (rel.status >= 300) throw new Error(JSON.stringify(rel));
    }
  }
  writeFileSync("/tmp/wt/state.json", JSON.stringify(await page.context().storageState()));
});
