// #770 timing walk: drives the real app (production build on the local stack) through the heavy flows and records,
// every 100 ms, what the page shows (busy text, URL) plus JPEG frames, so we can say how long each wait is and whether
// anything moves. Not app code, not a test: run by hand. Paths are absolute to the cloud session that made it.
// First: `npm run db:start`, `next build && next start`, `npm run invite -- eng770@example.test`.
// Usage: node walk.mts [latencyMs]
import { chromium } from "/home/user/mixdown/node_modules/playwright/index.mjs";
import { mkdirSync, writeFileSync } from "node:fs";
const B = "http://localhost:3000", MP = "http://127.0.0.1:55324", EMAIL = "eng770@example.test";
const LAT = Number(process.argv[2] ?? 0);
const OUT = `/tmp/s770/frames-${LAT}/`;
mkdirSync(OUT, { recursive: true });
const AUDIO = ["Song 1.wav", "Song 2.wav", "Song 3.wav"].map((f) => "/tmp/s770/audio/" + f);
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
await cdp.send("Network.enable");
if (LAT) await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: LAT, downloadThroughput: 5e6, uploadThroughput: 2.5e6 });

// Sign in through Mailpit.
await fetch(`${MP}/api/v1/messages`, { method: "DELETE" });
await page.goto(B + "/login");
await page.getByLabel("Email").fill(EMAIL);
await page.getByRole("button", { name: "Send magic link" }).click();
await page.getByRole("status").waitFor();
let link = "";
for (let i = 0; i < 30 && !link; i++) {
  await new Promise((r) => setTimeout(r, 500));
  const m = await (await fetch(`${MP}/api/v1/message/latest`)).json().catch(() => null);
  link = m?.HTML?.match(/href="([^"]+)"/)?.[1]?.replaceAll("&amp;", "&") ?? "";
}
await page.goto(link);
await page.waitForURL(/\/projects/);

/** Samples the page every 100 ms until `done()` or 30 s: busy lines, URL, and a frame every 300 ms. */
async function watch(label: string, act: () => Promise<void>, done: () => Promise<boolean>) {
  const t0 = Date.now(); const log: string[] = []; let last = ""; let n = 0;
  await act();
  while (Date.now() - t0 < 30000) {
    const ms = Date.now() - t0;
    const busy = await page.evaluate(() => {
      const words = /(Creating|Checking|Preparing|Uploading|Finishing|Deleting|Removing|Opening|Releasing|Adding|Saving)[^.\n]{0,40}/g;
      const t = document.body.innerText.match(words) ?? [];
      return [...new Set(t)].join(" | ");
    }).catch(() => "(navigating)");
    const line = `${new URL(page.url()).pathname}${new URL(page.url()).search ? "?…" : ""} :: ${busy}`;
    if (line !== last) { log.push(`${String(ms).padStart(6)} ms  ${line}`); last = line; }
    if (ms >= n * 300 && n < 20) { await page.screenshot({ path: `${OUT}${label}-${String(n).padStart(2, "0")}.jpg`, type: "jpeg", quality: 60 }).catch(() => {}); n++; }
    if (await done()) { log.push(`${String(Date.now() - t0).padStart(6)} ms  DONE`); break; }
    await new Promise((r) => setTimeout(r, 100));
  }
  console.log(`\n## ${label} (latency ${LAT} ms)\n` + log.join("\n"));
  return log;
}
const all: Record<string, string[]> = {};

// 1 New project with three WAVs: Create, then until the track page shows its player.
await page.goto(B + "/projects");
await page.getByRole("button", { name: "New project" }).click();
let dialog = page.getByRole("dialog", { name: "New project" });
await dialog.getByTestId("add-files-input").setInputFiles(AUDIO);
await dialog.getByRole("button", { name: /Create project/ }).waitFor();
await page.waitForFunction(() => !document.body.innerText.includes("Checking the files"));
await dialog.getByLabel("Title", { exact: true }).fill(`Timing ${LAT} ${Date.now()}`);
all.newProject = await watch("new-project", () => dialog.getByRole("button", { name: /Create project/ }).click(),
  async () => /\?track=/.test(page.url()) && (await page.getByRole("region", { name: "Mix" }).isVisible().catch(() => false)));
const projectUrl = page.url().split("?")[0];
// Let the uploads finish before the next flow.
await page.waitForFunction(() => !/Uploading|Preparing/.test(document.body.innerText), null, { timeout: 120000 }).catch(() => {});

// 2 Projects page -> that project (a plain link navigation, no loading.tsx).
await page.goto(B + "/projects");
all.openProject = await watch("open-project", () => page.getByRole("link", { name: /Timing/ }).first().click(),
  async () => page.url().startsWith(projectUrl) && (await page.getByRole("button", { name: "Project actions" }).isVisible().catch(() => false)));

// 3 Add tracks (two files) on the project page.
await page.getByRole("button", { name: "Add track", exact: true }).click();
dialog = page.getByRole("dialog", { name: "Add tracks" });
await dialog.getByTestId("add-files-input").setInputFiles(AUDIO.slice(0, 2));
const addBtn = dialog.getByRole("button", { name: /^Add/ }).last();
await page.waitForFunction(() => !document.body.innerText.includes("Checking the files"));
all.addTracks = await watch("add-tracks", () => addBtn.click(), async () => !(await dialog.isVisible().catch(() => false)) && !/Uploading|Preparing/.test(await page.evaluate(() => document.body.innerText)));

// 4 Delete the project.
await page.getByRole("button", { name: "Project actions" }).click();
await page.getByRole("menuitem", { name: "Delete project…" }).click();
dialog = page.getByRole("dialog");
const typed = await dialog.locator("input").first();
const title = await page.locator("h1").first().innerText();
await typed.fill(title.trim());
all.deleteProject = await watch("delete-project", () => dialog.getByRole("button", { name: /Delete/ }).last().click(), async () => new URL(page.url()).pathname === "/projects");

writeFileSync(`/tmp/s770/timings-${LAT}.json`, JSON.stringify(all, null, 2));
await browser.close();
