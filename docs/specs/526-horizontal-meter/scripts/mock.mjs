// #526 mockups: the real track page (local stack, data from seed.spec.ts) with the live meter's own markup rearranged
// by injected CSS, and fixed levels written into the CSS variables the meter draws from. No app code changes.
// Run: `node docs/specs/526-horizontal-meter/scripts/mock.mjs <out dir>` with `npm run dev` on http://localhost:3000.
// A record of how the mockups were made: it targets the meter's markup BEFORE #526 (the desktop bridge beside the phone
// markup, and the `--meter-*-d` / `-p` variables), so it doesn't recreate them against later code.
import { chromium, devices } from "playwright";
import { readFileSync, mkdirSync } from "node:fs";
const P = JSON.parse(readFileSync("/tmp/m526/paths.json"));
const OUT = process.argv[2] ?? "/tmp/m526/out";
mkdirSync(OUT, { recursive: true });

const M = '[data-testid="live-meter"]';
const DESK = `${M} > div:nth-child(1)`, PHONE = `${M} > div:nth-child(2)`;
const COMMON = `nextjs-portal{display:none!important}`;
// Every option: the well and the meter stack (the waveform gets the bridge's width back), the phone markup shown.
const STACK = `
:has(> ${M}){flex-direction:column!important;align-items:stretch!important;gap:12px!important}
${DESK}{display:none!important}
${PHONE}{display:flex!important}`;
const CSS = {
  today: "",
  // A: the phone's meter as it is: bars, scale, then the readouts in a row.
  A: STACK,
  // B: bars and scale on the left, the three readouts in a fixed column on the right.
  B: STACK + `
${PHONE}{flex-direction:row!important;align-items:center;gap:24px!important}
${PHONE} > div:first-child{flex:1}
${PHONE} > dl{flex-direction:column;flex-wrap:nowrap;width:210px;gap:2px}
${PHONE} > dl > div{justify-content:space-between}
${PHONE} > dl .sr-only{position:static;width:auto;height:auto;clip:auto;margin:0;overflow:visible;white-space:normal}`,
  // C: bars only; the readouts live in the Stats panel.
  C: STACK + `${PHONE} > dl{display:none!important}`,
};

async function levels(p, { over = false } = {}) {
  await p.evaluate(({ over }) => {
    const el = document.querySelector('[data-testid="live-meter"]');
    const v = over ? { l: 0.99, r: 0.97, lh: 1, rh: 0.995 } : { l: 0.8, r: 0.74, lh: 0.86, rh: 0.83 };
    for (const s of ["l", "r"]) {
      for (const k of ["d", "p"]) {
        el.style.setProperty(`--meter-${s}-${k}`, v[s]);
        el.style.setProperty(`--meter-${s}h-${k}`, v[s + "h"]);
      }
      el.style.setProperty(`--meter-${s}h-o`, 1);
    }
    el.removeAttribute("data-paused");
    if (over) el.setAttribute("data-over-l", "");
    const t = (part, x) => el.querySelectorAll(`[data-readout="${part}"]`).forEach((n) => (n.textContent = x));
    t("peak", over ? "0.4" : "−1.8");
    t("short", "−11.6");
    t("momentary", "−10.9");
    // A playhead part-way, as if playing.
    const ph = document.querySelector('[data-testid="playhead"]');
    if (ph) ph.style.left = "38%";
    for (const n of document.querySelectorAll("span, div")) if (n.children.length === 0 && n.textContent.trim() === "0:00") n.textContent = "1:16";
  }, { over });
}

// C: the Stats panel (a popover) open, with a LIVE group under its header holding the three readouts.
async function statsLive(p) {
  await p.getByRole("button", { name: "Stats", exact: true }).first().click();
  await p.waitForTimeout(600);
  await p.evaluate(() => {
    const dialog = document.querySelector('[role="dialog"]');
    const head = [...dialog.querySelectorAll("h3")].find((h) => h.textContent.trim() === "This version").parentElement;
    const dl = document.querySelector('[data-testid="live-meter"] > div:nth-child(2) dl').cloneNode(true);
    dl.querySelectorAll(".sr-only").forEach((n) => n.classList.remove("sr-only"));
    dl.style.cssText = "display:flex;flex-direction:column;gap:6px;margin:4px 0 10px";
    dl.querySelectorAll(":scope > div").forEach((d) => (d.style.cssText = "display:flex;justify-content:space-between;align-items:baseline;border-bottom:1px solid var(--line);padding-bottom:6px"));
    const box = document.createElement("div");
    box.innerHTML = `<div style="font:400 12px var(--font-jetbrains-mono),monospace;color:var(--faint);letter-spacing:.08em;margin:6px 0 4px">LIVE <span style="letter-spacing:0;text-transform:none">· while it plays</span></div>`;
    box.appendChild(dl);
    head.after(box);
  });
}

const b = await chromium.launch();
const shots = [];
for (const theme of ["dark", "light"]) {
  for (const [w, tag] of [[1280, "desktop"], [1024, "narrow"]]) {
    for (const opt of ["today", "A", "B", "C"]) {
      for (const over of opt === "today" ? [false] : [false, true]) {
        if (over && w !== 1280) continue;
        const ctx = await b.newContext({ storageState: "/tmp/m526/state.json", viewport: { width: w, height: 640 }, deviceScaleFactor: 2 });
        await ctx.addCookies([{ name: "mixdown-theme", value: theme, url: "http://localhost:3000" }]);
        const p = await ctx.newPage();
        await p.goto(P.track);
        await p.waitForTimeout(2000);
        await p.addStyleTag({ content: COMMON + CSS[opt] });
        await levels(p, { over });
        if (opt === "C") await statsLive(p);
        await p.waitForTimeout(200);
        const card = p.locator("section").filter({ has: p.getByTestId("live-meter") }).first();
        const name = `${opt}-${tag}${over ? "-over" : ""}-${theme}.png`;
        if (opt === "C") {
          const a = await card.boundingBox(), d = await p.getByRole("dialog").boundingBox();
          const x = a.x - 8, y = a.y - 8, r = Math.max(a.x + a.width, d.x + d.width) + 8, btm = Math.max(a.y + a.height, d.y + d.height) + 8;
          await p.setViewportSize({ width: w, height: Math.ceil(btm) + 20 });
          await p.screenshot({ path: `${OUT}/${name}`, clip: { x, y, width: r - x, height: btm - y } });
        } else await card.screenshot({ path: `${OUT}/${name}` });
        shots.push(name);
        await ctx.close();
      }
    }
  }
  // Phone, for reference: today's phone meter (A keeps it as is).
  const ctx = await b.newContext({ ...devices["iPhone 13"], storageState: "/tmp/m526/state.json" });
  await ctx.addCookies([{ name: "mixdown-theme", value: theme, url: "http://localhost:3000" }]);
  const p = await ctx.newPage();
  await p.goto(P.track);
  await p.waitForTimeout(2000);
  await p.addStyleTag({ content: COMMON });
  await levels(p);
  const card = p.locator("section").filter({ has: p.getByTestId("live-meter") }).first();
  await card.screenshot({ path: `${OUT}/phone-${theme}.png` });
  shots.push(`phone-${theme}.png`);
  await ctx.close();
}
await b.close();
console.log(shots.join("\n"));
