// #573 usage display mockups: the real pages (local stack, seeded by seed.spec.ts) with injected markup in the design
// tokens. Usage: node mock.mjs <out-dir>. Copy is a proposal, in our own words. Numbers are made up.
import { chromium, devices } from "/home/user/mixdown/node_modules/playwright/index.mjs";
import { readFileSync, mkdirSync } from "node:fs";
import { CSS, ICON } from "/home/user/mixdown/docs/specs/528-delivery/scripts/common.mjs";
const B = "http://localhost:3000", O = "/tmp/s573/";
const dir = process.argv[2] ?? O + "mk"; mkdirSync(dir, { recursive: true });
const PHONE = devices["iPhone 13"];
const browser = await chromium.launch();
const EXTRA = `.mk-bar{height:6px} .mk-bar.warn i{background:var(--danger)} .mk-meter{display:flex;align-items:center;gap:10px}`;

async function open(url, phone, theme) {
  const ctx = await browser.newContext({ ...(phone ? { ...PHONE, deviceScaleFactor: 2 } : { viewport: { width: 1280, height: 760 }, deviceScaleFactor: 1 }), storageState: O + "state.json" });
  await ctx.addCookies([{ name: "mixdown-theme", value: theme, url: B }]);
  const p = await ctx.newPage();
  await p.goto(B + url, { waitUntil: "networkidle" });
  await p.addStyleTag({ content: CSS + EXTRA });
  // Leftover E2E projects (timestamped titles) are hidden: the frame shows the seeded studio only.
  await p.evaluate(() => document.querySelectorAll("tr").forEach((r) => /\d{10,}/.test(r.textContent) && r.classList.add("mk-hidden")));
  await p.waitForTimeout(700);
  return { ctx, p };
}

// What each state says. used/limit in GB; freeing = deletes the worker hasn't finished yet.
const STATES = {
  normal: { used: 12.4, freeing: 0 },
  near: { used: 18.6, freeing: 0 },
  full: { used: 19.97, freeing: 1.2 },
};
const card = ({ used, freeing }) => {
  const pct = Math.min(100, (used / 20) * 100), near = pct >= 90;
  const left = (20 - used).toFixed(used > 19.9 ? 2 : 1).replace(/\.?0+$/, "");
  return `<div class="mk-col" style="gap:12px">
    <div class="mk-row" style="justify-content:space-between;gap:12px"><h2 class="mk-h3">Storage</h2>${used > 19.9 ? `<span class="mk-tag d">Full</span>` : near ? `<span class="mk-tag a">Almost full</span>` : ""}</div>
    <div class="mk-col" style="gap:6px">
      <div class="mk-row" style="justify-content:space-between;gap:12px;font-size:14px"><span><span class="mk-mono">${used.toFixed(1)} GB</span> <span class="mk-sub">of 20 GB used</span></span><span class="mk-sub mk-mono">${left} GB left</span></div>
      <div class="mk-bar"><i style="width:${pct}%"></i></div>
    </div>
    ${freeing ? `<p class="mk-xs">${freeing} GB from deleted versions is still being cleared. It frees up in a few minutes.</p>` : ""}
    <p class="mk-xs">Every file counts: mixes, playback and preview copies, and extra delivery files. When it's full, uploads stop until you delete older versions or extra files.</p>
  </div>`;
};
const warn = ({ used }) => `<div class="mk-warn" data-mk="warn">${ICON.warn}<span>Your studio has <span class="mk-mono">${(20 - used).toFixed(1)} GB</span> of its 20 GB left. Delete older versions or extra files to keep uploading. <a class="mk-a" href="#">Storage</a></span></div>`;

async function profile(p, s) {
  await p.evaluate((html) => {
    const studio = document.querySelector('[aria-label="Studio"]') ?? document.querySelector('[aria-label="Name"]');
    const c = studio.cloneNode(false); c.setAttribute("aria-label", "Storage"); c.innerHTML = html; studio.after(c);
  }, card(s));
}
async function projectsWarn(p, s) {
  await p.evaluate((html) => { const h = document.querySelector("main > *"); h.insertAdjacentHTML("afterend", html); }, warn(s));
}
async function projectsMeta(p, s) {
  await p.evaluate(({ used }) => {
    const h1 = document.querySelector("main h1");
    h1.insertAdjacentHTML("afterend", `<div class="mk-meter mk-sub" style="margin-top:2px;flex-wrap:wrap"><span><span class="mk-mono">${used.toFixed(1)} GB</span> of 20 GB used</span><div class="mk-bar" style="width:120px"><i style="width:${used / 20 * 100}%"></i></div></div>`);
  }, s);
}

const frames = [
  ["A1-profile-storage", "/profile", (p) => profile(p, STATES.normal)],
  ["A2-profile-almost-full", "/profile", (p) => profile(p, STATES.near)],
  ["A3-profile-full-freeing", "/profile", (p) => profile(p, STATES.full)],
  ["A4-projects-almost-full", "/projects", (p) => projectsWarn(p, STATES.near)],
  ["B1-projects-always", "/projects", (p) => projectsMeta(p, STATES.normal)],
];
for (const [name, url, fn] of frames) for (const phone of [false, true]) for (const theme of ["dark", "light"]) {
  if (theme === "light" && phone) continue;
  const { ctx, p } = await open(url, phone, theme);
  await fn(p);
  await p.waitForTimeout(200);
  await p.evaluate(() => document.querySelector('[aria-label="Storage"]')?.scrollIntoView({ block: "center" }));
  await p.screenshot({ path: `${dir}/${name}-${phone ? "phone" : "desktop"}-${theme}.png`, fullPage: !phone });
  await ctx.close();
}
await browser.close();
