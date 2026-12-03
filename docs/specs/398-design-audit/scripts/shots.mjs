// Design audit #398: how the screenshots and mockups were made. Not app code, not a test: run by hand.
// 1. Audio: five ~4-minute MP3s made with ffmpeg's aevalsrc (noise and a low sine under a slow envelope), in
//    /tmp/claude-0/audit/audio/ (low-tide, lanterns, glasshouse, northbound, slow-burn .mp3).
// 2. Seed: copy audit-seed.spec.ts into apps/web/e2e/, run it alone (`npx playwright test e2e/audit-seed.spec.ts
//    --project chromium --workers 1`) against `npm run dev`, then delete the copy. It writes session states and paths
//    to /tmp/claude-0/audit/. Never leave the copy in e2e/: it's slow (15 min timeout) and isn't a test.
//    Then `node more-comments.mjs` adds J.M.'s four comments on Low Tide v3.
// 3. `node shots.mjs <out-dir> 1` takes the before screenshots; `node mock.mjs <out-dir>` the mockups: the real pages,
//    rearranged in the browser with a few injected styles that use the design system's tokens (no app code changes).
// Paths are absolute to the cloud session that made them; change them to run elsewhere.
import { chromium, devices } from "/home/user/mixdown/node_modules/playwright/index.mjs";
import { readFileSync, mkdirSync } from "node:fs";
const B = "http://localhost:3000";
const P = JSON.parse(readFileSync("/tmp/claude-0/audit/paths.json"));
const out = process.argv[2]; const dsf = Number(process.argv[3] ?? 1); const only = process.argv[4];
mkdirSync(out, { recursive: true });
const albumId = P.album.split("/").pop(), singleId = P.single.split("/").pop();
const S = "/tmp/claude-0/audit/state.json", C = "/tmp/claude-0/audit/client-state.json", C2 = "/tmp/claude-0/audit/client2-state.json";
const shots = [
  ["01-projects", S, "/projects"],
  ["02-project-album", S, P.album],
  ["03-project-single", S, P.single],
  ["04-record-studio", S, `${P.album}/record`],
  ["05-profile", S, "/profile"],
  ["06-new-project", S, "/projects/new"],
  ["07-add-track", S, `${P.album}/tracks/new`],
  ["08-client-preview", S, `/review/${albumId}`],
  ["09-landing", null, P.shares.album],
  ["10-review-album", C, `/review/${albumId}`],
  ["11-review-single", C2, `/review/${singleId}`],
  ["12-record-client", C, `/review/${albumId}/record`],
  ["13-track-menu", S, P.album, async (p) => { await p.getByRole("button", { name: /^Actions for Paper Lanterns/ }).first().click(); }, false],
  ["14-record-dialog", S, P.album, async (p) => { await p.getByRole("button", { name: /Record client review/ }).first().click(); }],
  ["15-manage-versions", S, P.album, async (p) => { await p.getByRole("button", { name: /^Actions for Low Tide/ }).first().click(); await p.getByRole("menuitem", { name: /Manage versions/ }).click(); }],
  ["16-edit-details", S, P.album, async (p) => { await p.getByRole("button", { name: "Edit details" }).click(); }],
];
const browser = await chromium.launch();
for (const theme of ["dark", "light"]) for (const dev of ["desktop", "phone"]) {
  if (only && !only.split(",").includes(`${theme}-${dev}`)) continue;
  for (const [name, state, url, act, full = true] of shots) {
    const opts = dev === "phone" ? { ...devices["iPhone 13"], deviceScaleFactor: 2 } : { viewport: { width: 1280, height: 860 }, deviceScaleFactor: dsf };
    const ctx = await browser.newContext({ ...opts, colorScheme: theme, ...(state ? { storageState: state } : {}) });
    const p = await ctx.newPage();
    try {
      await p.goto(B + url, { waitUntil: "networkidle" });
      await p.addStyleTag({ content: "nextjs-portal{display:none!important}" }); await p.waitForTimeout(1200);
      if (act) { await act(p); await p.waitForTimeout(700); }
      await p.screenshot({ path: `${out}/${name}-${dev}-${theme}.${dev === "phone" ? "jpg" : "png"}`, fullPage: act ? false : full, ...(dev === "phone" ? { type: "jpeg", quality: 80 } : {}) });
      console.log("ok", name, dev, theme);
    } catch (e) { console.log("FAIL", name, dev, theme, String(e).slice(0, 200)); }
    await ctx.close();
  }
}
await browser.close();
