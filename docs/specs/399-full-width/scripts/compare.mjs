// Spike #399: puts the three variants of one page at one width side by side, labelled (node compare.mjs <shots> <out>).
import { chromium } from "/home/user/mixdown/node_modules/playwright/index.mjs";
import { readFileSync, mkdirSync } from "node:fs";
const [shots, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const label = {
  today: ["Today", "960 px column; comments after the track sheet"],
  A: ["A · two panes, 1280 px cap (recommended)", "Comments beside the player; the page stops growing at 1280"],
  B: ["B · two panes, full width", "Same panes; the left one grows with the window"],
};
const b = await chromium.launch();
for (const theme of ["dark", "light"]) for (const [page, ws] of [["project", [1280, 1440, 1920]], ["client", [1280, 1440, 1920]], ["projects", [1440]]]) for (const w of ws) {
  const lab = page === "projects" ? { today: ["Today", "960 px shell"], A: ["A · 1280 px shell", "The table gets 320 px wider"], B: ["B · full width", "The table spans the window"] } : label;
  const img = (v) => `data:image/png;base64,${readFileSync(`${shots}/${page}-${w}-${v}-${theme}.png`).toString("base64")}`;
  const bg = theme === "dark" ? "#0d0d0c" : "#efece6", fg = theme === "dark" ? "#ecebe8" : "#1b1a18", sub = theme === "dark" ? "#9a978f" : "#6b6862";
  const same = w <= 1280 ? `<p class="n">At ${w} px, A and B look the same: the cap only matters above 1328 px.</p>` : "";
  const html = `<html><body style="margin:0;background:${bg};color:${fg};font:14px/1.4 system-ui,sans-serif;padding:16px">
  <h1 style="font-size:18px;margin:0 0 4px">${page === "client" ? "Client's review page" : page === "project" ? "Project page (studio)" : "Projects list"} at ${w} px, ${theme}</h1>${same.replace('class="n"', `style="margin:0 0 12px;color:${sub}"`)}
  <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-top:8px">${["today", "A", "B"].map((v) => `<figure style="margin:0">
  <figcaption style="margin-bottom:6px"><b>${lab[v][0]}</b><br><span style="color:${sub}">${lab[v][1]}</span></figcaption>
  <img src="${img(v)}" style="width:100%;outline:1px solid ${sub}"></figure>`).join("")}</div></body></html>`;
  const ctx = await b.newContext({ viewport: { width: 1920, height: 600 }, deviceScaleFactor: 2 });
  const p = await ctx.newPage(); await p.setContent(html); await p.waitForTimeout(200);
  await p.screenshot({ path: `${out}/${page}-${w}-${theme}.png`, fullPage: true });
  await ctx.close(); console.log("ok", page, w, theme);
}
await b.close();
