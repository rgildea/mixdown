// #541 flow walk: drives the real app (local stack) through approved -> release -> client download, shooting every state.
import { chromium, devices } from "/home/user/mixdown/node_modules/playwright/index.mjs";
import { readFileSync, writeFileSync } from "node:fs";
const B = "http://localhost:3000", O = "/tmp/s541/", OUT = O + "shots/";
const P = JSON.parse(readFileSync(O + "paths.json"));
P.review = { album: "/review/" + P.album.split("/").pop(), single: "/review/" + P.single.split("/").pop() };
const ST = { studio: O + "state.json", album: O + "client-state.json", single: O + "client2-state.json" };
const PHONE = devices["iPhone 13"];
const browser = await chromium.launch();
const log = [];
async function ctx(who, phone, light) {
  const c = await browser.newContext({ ...(phone ? PHONE : { viewport: { width: 1280, height: 860 } }), deviceScaleFactor: 1, storageState: ST[who], acceptDownloads: true });
  if (light) await c.addCookies([{ name: "mixdown-theme", value: "light", domain: "localhost", path: "/" }]);
  await c.addInitScript(() => { const s = document.createElement("style"); s.textContent = "nextjs-portal{display:none!important}"; document.addEventListener("DOMContentLoaded", () => document.head.append(s)); });
  return c;
}
const settle = (p) => p.waitForLoadState("networkidle").catch(() => {}).then(() => p.waitForTimeout(1200));
// A static state in all four variants (desktop dark/light, phone dark/light).
async function four(name, who, url, prep) {
  for (const [phone, light] of [[false, false], [false, true], [true, false], [true, true]]) {
    const c = await ctx(who, phone, light); const p = await c.newPage();
    await p.goto(B + url); await settle(p);
    if (prep) await prep(p);
    await p.screenshot({ path: `${OUT}${name}-${phone ? "phone" : "desktop"}-${light ? "light" : "dark"}.png`, fullPage: true });
    await c.close();
  }
  log.push(name); console.log("shot", name);
}
async function one(p, name) { await p.screenshot({ path: `${OUT}${name}.png`, fullPage: true }); log.push(name); console.log("shot", name); }

const album = P.album, single = P.single;
await four("03-client-before-single-preview", "single", P.review.single);
await four("11-client-after-release-album", "album", P.review.album);
// Client downloads: the busy moment, and what the browser gets.
{
  const c = await ctx("album", false, false); const p = await c.newPage();
  await p.goto(B + P.review.album); await settle(p);
  await p.route("**/api/deliveries/items/**", async (r) => { await new Promise((x) => setTimeout(x, 1500)); await r.continue(); });
  const dl = p.waitForEvent("download", { timeout: 20_000 }).catch(() => null);
  await p.getByRole("button", { name: /^Download / }).first().click();
  await p.waitForTimeout(400); await one(p, "12a-client-download-busy-desktop-dark");
  const d = await dl; console.log("download:", d ? d.suggestedFilename() : "none (navigated?)", p.url());
  await p.waitForTimeout(1500); await one(p, "12b-client-after-download-desktop-dark");
  await c.close();
}
{
  const c = await ctx("album", true, false); const p = await c.newPage();
  await p.goto(B + P.review.album); await settle(p);
  const dl = p.waitForEvent("download", { timeout: 20_000 }).catch(() => null);
  await p.getByRole("button", { name: /^Download / }).first().click();
  const d = await dl; console.log("phone download:", d ? d.suggestedFilename() : "none", p.url());
  await c.close();
}
// --- Single: Require payment on Preview ---
{
  const c = await ctx("studio", false, false); const p = await c.newPage();
  await p.goto(B + single + "/delivery"); await settle(p);
  await p.getByRole("radio", { name: /Require payment/ }).check(); await p.waitForTimeout(300);
  await one(p, "13a-single-release-required-desktop-dark");
  await p.getByRole("button", { name: /^Release (to|files)/ }).last().click();
  await p.getByRole("heading", { level: 1, name: "Delivery" }).waitFor({ timeout: 30_000 }); await settle(p);
  await c.close();
}
await four("13-studio-single-waiting", "studio", single + "/delivery");
await four("14-studio-single-project-waiting", "studio", single);
await four("15-client-single-locked", "single", P.review.single);
{
  const c = await ctx("studio", false, false); const p = await c.newPage();
  await p.goto(B + single + "/delivery"); await settle(p);
  await p.getByRole("button", { name: "Mark as paid" }).click(); await settle(p); await p.waitForTimeout(1000);
  await c.close();
}
await four("16-studio-single-paid", "studio", single + "/delivery");
await four("17-client-single-paid", "single", P.review.single);
// --- Album: withdraw ---
{
  const c = await ctx("studio", false, false); const p = await c.newPage();
  await p.goto(B + album + "/delivery"); await settle(p);
  await p.getByRole("button", { name: "Withdraw…" }).click(); await p.waitForTimeout(400);
  await one(p, "18a-withdraw-confirm-desktop-dark");
  await p.getByRole("button", { name: "Withdraw delivery" }).click();
  await settle(p); await p.waitForTimeout(1000); await one(p, "18b-after-withdraw-desktop-dark");
  await c.close();
}
await four("19-client-withdrawn", "album", P.review.album);
await four("20-studio-project-withdrawn", "studio", album);
writeFileSync(O + "log.json", JSON.stringify(log));
await browser.close();
