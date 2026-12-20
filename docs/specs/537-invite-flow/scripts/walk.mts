// #537 flow walk: drives the real app (local stack) from the home page through sign-in to the first pages a newly
// invited engineer sees, shooting every state. Not app code, not a test: run by hand. Paths are absolute to the cloud
// session that made it (/tmp/s537/, /home/user/mixdown/). First: `npm run db:start`, `npm run dev`, and
// `npm run invite -- jo.new@example.test` (a fresh address each run: the walk signs in as it).
// Usage: node walk.mts [email]
import { chromium, devices } from "/home/user/mixdown/node_modules/playwright/index.mjs";
import { mkdirSync, writeFileSync } from "node:fs";
const B = "http://localhost:3000", MP = "http://127.0.0.1:55324", O = "/tmp/s537/", OUT = O + "shots/";
mkdirSync(OUT, { recursive: true });
const EMAIL = process.argv[2] ?? "jo.new@example.test";
const PHONE = devices["iPhone 13"];
const browser = await chromium.launch();
async function ctx(phone, light, state) {
  const vp = phone ? { ...PHONE, viewport: { width: 390, height: 664 } } : { viewport: { width: 1280, height: 860 } };
  const c = await browser.newContext({ ...vp, deviceScaleFactor: 1, storageState: state });
  await c.addCookies([{ name: "mixdown-theme", value: light ? "light" : "dark", url: B }]);
  await c.addInitScript(() => { const s = document.createElement("style"); s.textContent = "nextjs-portal{display:none!important}"; document.addEventListener("DOMContentLoaded", () => document.head.append(s)); });
  return c;
}
const settle = (p) => p.waitForLoadState("networkidle").catch(() => {}).then(() => p.waitForTimeout(800));
const VARIANTS = [[false, false], [false, true], [true, false], [true, true]];
const name = (n, phone, light) => `${n}-${phone ? "phone" : "desktop"}-${light ? "light" : "dark"}`;
async function shot(p, n, full = true) { await p.screenshot({ path: `${OUT}${n}.png`, fullPage: full }); console.log("shot", n, p.url()); }
async function four(n, url, state, prep) {
  for (const [phone, light] of VARIANTS) {
    const c = await ctx(phone, light, state); const p = await c.newPage();
    await p.goto(B + url); await settle(p);
    if (prep) await prep(p);
    await shot(p, name(n, phone, light)); await c.close();
  }
}
async function latestMail() {
  const r = await fetch(`${MP}/api/v1/message/latest`); return r.ok ? r.json() : null;
}
async function clearMail() { await fetch(`${MP}/api/v1/messages`, { method: "DELETE" }); }

// 01 the home page, signed out
await four("01-home", "/");
// 02 its one action, "Go to my projects", signed out -> the login page
await four("02-login-from-home", "/", undefined, async (p) => { await p.getByRole("link", { name: "Go to my projects" }).click(); await settle(p); });
// 03 Send magic link: Sending… (slowed), then the sent line
await clearMail();
for (const [phone, light] of [[false, false], [true, false]]) {
  const c = await ctx(phone, light); const p = await c.newPage();
  await p.goto(B + "/login?next=%2Fprojects"); await settle(p);
  await p.getByLabel("Email").fill(EMAIL);
  await p.route("**/login**", async (r) => { if (r.request().method() === "POST") await new Promise((x) => setTimeout(x, 2000)); await r.continue(); });
  await p.getByRole("button", { name: "Send magic link" }).click();
  await p.waitForTimeout(400); await shot(p, name("03a-sending", phone, light), false);
  await p.getByText("a sign-in link is on its way").waitFor(); await p.waitForTimeout(300);
  await shot(p, name("03b-sent", phone, light), false);
  await c.close();
  if (!phone) break; // one email is enough; the phone run reuses it below
}
// 04 the email in Mailpit, as the person reads it
await new Promise((x) => setTimeout(x, 1500));
const mail = await latestMail();
writeFileSync(O + "mail.json", JSON.stringify({ subject: mail.Subject, from: mail.From, html: mail.HTML, text: mail.Text }, null, 2));
const link = mail.HTML.match(/href="([^"]+)"/)[1].replaceAll("&amp;", "&");
for (const phone of [false, true]) {
  const c = await ctx(phone, false); const p = await c.newPage();
  await p.setContent(`<div style="font:13px system-ui;padding:12px 16px;border-bottom:1px solid #ddd;background:#f6f6f6"><b>From:</b> ${mail.From.Name} &lt;${mail.From.Address}&gt;<br><b>Subject:</b> ${mail.Subject}</div>${mail.HTML}`);
  await shot(p, `04-magic-link-email-${phone ? "phone" : "desktop"}`); await c.close();
}
// 05 open the link: /auth/callback -> wherever it lands (another browser, as when opened from a phone's mail app)
{
  const c = await ctx(false, false); const p = await c.newPage();
  const hops = []; p.on("framenavigated", (f) => { if (f === p.mainFrame()) hops.push(f.url()); });
  await p.goto(link); await settle(p);
  writeFileSync(O + "hops.json", JSON.stringify(hops, null, 2));
  await c.storageState({ path: O + "new-state.json" });
  await c.close();
  // the same link again: used
  const c2 = await ctx(false, false); const p2 = await c2.newPage();
  await p2.goto(link); await settle(p2); await shot(p2, "05b-link-used-desktop-dark"); await c2.close();
}
const NEW = O + "new-state.json";
// 06 the first page: Projects, empty
await four("06-projects-empty", "/projects", NEW);
// 07 New project, first time
await four("07-new-project", "/projects", NEW, async (p) => { await p.getByRole("button", { name: /New project/ }).first().click(); await p.waitForTimeout(500); });
// 08 Profile: no name, no studio
await four("08-profile-new", "/profile", NEW);
// 09 the home page signed in
await four("09-home-signed-in", "/", NEW);
// 10 the Terms page
for (const phone of [false, true]) { const c = await ctx(phone, false); const p = await c.newPage(); await p.goto(B + "/terms"); await settle(p); await shot(p, name("10-terms", phone, false)); await c.close(); }
// 11 a stranger (not invited) asks for a link: same sent line, no email
await clearMail();
{ const c = await ctx(false, false); const p = await c.newPage(); await p.goto(B + "/login"); await settle(p);
  await p.getByLabel("Email").fill("stranger@example.test"); await p.getByRole("button", { name: "Send magic link" }).click();
  await p.getByText("a sign-in link is on its way").waitFor(); await shot(p, "11-stranger-sent-desktop-dark", false); await c.close();
  await new Promise((x) => setTimeout(x, 1500)); console.log("mail after stranger:", (await latestMail())?.Subject ?? "none"); }
await browser.close();
