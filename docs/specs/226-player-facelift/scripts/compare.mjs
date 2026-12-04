// Puts each view's variants side by side with labels: `node compare.mjs <shots-dir> <out-dir>` (the player shots in
// <shots>/player, the others in <shots>/other).
import { chromium } from "/home/user/mixdown/node_modules/playwright/index.mjs";
import { readFileSync, mkdirSync } from "node:fs";
const [shots, outDir] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const T = { today: ["Today", "main, with #462-#465 and #471 drawn in"], A: ["A · Readout strip", "Meter and stats in one strip under the transport"], B: ["B · Meter bridge (recommended)", "Vertical meter beside the waveform; stats behind a button"] };
const sheets = (th) => [
  [`player-studio-desktop-${th}`, "Player card, studio, 1280 px window (two panes, #471)", 2400, [["today", "A", "B"].map((v) => [`player/studio-album-${v}-${th}.png`, ...T[v]])]],
  [`player-studio-phone-${th}`, "Player card, studio, phone: a track with 3 versions (top) and with 1 renamed version (bottom)", 1500, [
    ["today", "A", "B"].map((v) => [`player/studio-album-phone-${v}-${th}.png`, ...T[v]]),
    ["today", "A", "B"].map((v) => [`player/studio-one-phone-${v}-${th}.png`, v === "today" ? "Today (#405)" : T[v][0], v === "today" ? "Blank picker row gone; name, file and details squeezed" : "The same card with one version"]),
  ]],
  [`player-client-${th}`, "Player card, client (A and B are the same for a client: no stats or meter yet, see ADR question)", 2400, [[
    [`player/client-album-today-${th}.png`, "Today", "Desktop, 1280 px"], [`player/client-album-A-${th}.png`, "A and B", "Desktop, 1280 px"],
    [`player/client-album-phone-today-${th}.png`, "Today", "Phone"], [`player/client-album-phone-A-${th}.png`, "A and B", "Phone"]]]],
  [`theme-desktop-${th}`, "Theme switch (#242), desktop", 1920, [[
    [`other/theme-A-studio-desktop-${th}.png`, "A · Header switch (recommended)", "Studio page: a button in the header, a 3-way menu"],
    [`other/theme-A-client-desktop-${th}.png`, "A · Header switch", "Client's page: the same button"],
  ], [
    [`other/theme-B-studio-desktop-${th}.png`, "B · Profile and footer", "Studio: Appearance in Profile"],
    [`other/theme-B-client-desktop-${th}.png`, "B · Profile and footer", "Client's page: in the footer"],
  ]]],
  [`theme-phone-${th}`, "Theme switch (#242), phone", 1500, [[
    [`other/theme-A-studio-phone-${th}.png`, "A · studio", "Header switch"], [`other/theme-A-client-phone-${th}.png`, "A · client", "Header switch"],
    [`other/theme-B-studio-phone-${th}.png`, "B · studio", "Profile"], [`other/theme-B-client-phone-${th}.png`, "B · client", "Footer"]]]],
  [`single-${th}`, "A single's title shown once (#466): its status moves to the meta line", 1920, [
    [[`other/single-today-desktop-${th}.png`, "Today", "Title twice"], [`other/single-after-desktop-${th}.png`, "After", "Title once, status on the meta line"]],
  ]],
  [`single-phone-${th}`, "A single's title shown once (#466), phone", 1100, [
    [[`other/single-today-phone-${th}.png`, "Today", ""], [`other/single-after-phone-${th}.png`, "After", ""]],
  ]],
  [`record-desktop-${th}`, "Approval record: a review's note once (#466)", 1920, [[
    [`other/record-today-desktop-${th}.png`, "Today", "The note under every track"], [`other/record-A-desktop-${th}.png`, "A · On the first track", "Other tracks point to it"],
    [`other/record-B-desktop-${th}.png`, "B · Reviews block (recommended)", "Each review once, above the tracks"]]]],
  [`record-phone-${th}`, "Approval record (#466), phone", 1500, [[
    [`other/record-today-phone-${th}.png`, "Today", ""], [`other/record-A-phone-${th}.png`, "A", ""], [`other/record-B-phone-${th}.png`, "B (recommended)", ""]]]],
];
const b = await chromium.launch();
for (const th of ["dark", "light"]) for (const [name, title, width, rows] of sheets(th)) {
  const bg = th === "dark" ? "#0d0d0c" : "#e6e2da", fg = th === "dark" ? "#ecebe8" : "#1b1a18", sub = th === "dark" ? "#9a978f" : "#5f5a52";
  const img = (f) => `data:image/png;base64,${readFileSync(`${shots}/${f}`).toString("base64")}`;
  const html = `<html><body style="margin:0;background:${bg};color:${fg};font:15px/1.4 system-ui,sans-serif;padding:20px">
  <h1 style="font-size:20px;margin:0 0 12px">${title} · ${th}</h1>
  ${rows.map((r) => `<div style="display:grid;grid-template-columns:repeat(${r.length},1fr);gap:20px;margin-bottom:24px;align-items:start">${r.map(([f, l, s]) => `<figure style="margin:0">
  <figcaption style="margin-bottom:8px"><b>${l}</b>${s ? `<br><span style="color:${sub}">${s}</span>` : ""}</figcaption>
  <img src="${img(f)}" style="width:100%;outline:1px solid ${sub}"></figure>`).join("")}</div>`).join("")}</body></html>`;
  const ctx = await b.newContext({ viewport: { width, height: 600 }, deviceScaleFactor: 1.5 });
  const p = await ctx.newPage(); await p.setContent(html); await p.waitForTimeout(300);
  await p.screenshot({ path: `${outDir}/${name}.png`, fullPage: true });
  await ctx.close(); console.log("ok", name);
}
await b.close();
