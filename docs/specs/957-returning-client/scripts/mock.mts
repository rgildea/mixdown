// #957 mockups: the real pages on the local stack (seed.spec.ts made the projects), each option drawn by changing their
// markup. Nothing here ships. Run: OUT=/tmp/wt/out/ node mock.mts [filter]
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";
const require = createRequire("/home/user/mixdown/apps/web/x.js");
const { chromium, devices } = require("@playwright/test");
const P = JSON.parse(readFileSync("/tmp/wt/paths.json", "utf8"));
const OUT = process.env.OUT ?? "/tmp/wt/out/";
mkdirSync(OUT, { recursive: true });
const only = process.argv[2] ? new RegExp(process.argv[2]) : null;

// Runs in the page. Shared drawing helpers and the clean-up every frame gets.
function base() {
  const st = document.createElement("style");
  st.textContent = `nextjs-portal{display:none!important}`;
  document.head.append(st);
  for (const e of document.querySelectorAll("header *")) if (!e.children.length && /@example\.test/.test(e.textContent)) e.textContent = "rg@example.test";
  for (const e of document.querySelectorAll("[data-testid=stage-line] *")) if (!e.children.length && /just now|min/.test(e.textContent)) e.textContent = "3 h ago";
  const tones = {
    neutral: "bg-surface-raised text-muted ring-line-strong",
    success: "bg-success-surface text-success ring-success-line",
    danger: "bg-danger-surface text-danger-strong ring-danger-line",
    accent: "bg-accent-surface text-accent-text ring-accent-line",
  };
  window.tag = (t, tone) => `<span class="inline-flex min-h-5 items-center whitespace-nowrap rounded-control px-1.5 text-xs font-medium leading-4 ring-1 ring-inset ${tones[tone]}">${t}</span>`;
  const b = "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-control h-control px-4 text-sm font-medium";
  window.btn = (t, primary) => `<a class="${b} ${primary ? "bg-primary text-on-primary" : "bg-surface text-foreground ring-1 ring-line-strong ring-inset"}">${t}</a>`;
  window.link = (t) => `<a class="text-foreground underline decoration-line-active underline-offset-4">${t}</a>`;
}

// --- The client (#927) -----------------------------------------------------------------------------------------------

function drawLanding({ title, tracks, replied }) {
  const h1 = document.querySelector("h1");
  h1.textContent =
    tracks.length === 1 ? `${tracks[0]} has a new mix`
    : tracks.length === 2 ? `${tracks[0]} and ${tracks[1]} have new mixes`
    : `${tracks.length} tracks have new mixes`;
  h1.nextElementSibling.innerHTML = `<span class="font-medium text-foreground">${title}</span> · From Northside Studio${replied ? `<br>They also replied to your ${replied === 1 ? "comment" : "comments"}.` : ""}`;
}

/** `state`: "waiting" (just arrived), "elsewhere" (another track is open), "picked", "sent". */
function drawReview({ opt, waiting, approved, state }) {
  const n = waiting.length;
  const names = waiting.map((w) => w.title);
  const open = waiting.find((w) => w.open);
  for (const w of waiting) {
    const row = document.querySelector(`table[aria-label=Tracks] tr[aria-label="${w.title}"]`);
    if (!row) continue;
    const t = state === "sent" ? tag("Approved", "success") + `<span class="text-xs text-subtle">${w.client}</span>` : state === "picked" && w.open ? tag("Approve", "success") : tag("New mix", "accent");
    row.querySelector("[data-testid=sheet-status] span").innerHTML = t;
    row.querySelector(".sm\\:hidden").innerHTML = t;
  }
  // The bar.
  const bar = document.querySelector("section[aria-label='Your review'] > div");
  const list = names.length > 2 ? `${names[0]}, ${names[1]} and ${names.length - 2} more` : names.join(" and ");
  if (state !== "sent") {
    const left = state === "picked" ? n - 1 : n;
    const head = state === "picked" ? "Your review" : `${n} new ${n === 1 ? "mix" : "mixes"} to review`;
    const sub = state === "picked" ? `<span class="text-success">1 approve</span>${left ? `<span>${left} to go</span>` : ""}` : `<span>${list}${approved ? ` · you approved the other ${approved}` : ""}</span>`;
    bar.innerHTML = `<div class="flex min-w-0 flex-col gap-0.5"><h2 class="text-sm font-medium">${head}</h2><p class="flex flex-wrap items-center gap-x-2.5 text-xs text-subtle">${sub}</p></div>` +
      (state === "elsewhere" ? btn(`Go to ${names[0]}`, true) : btn("Submit review", true));
  }
  if (!open) return;
  // The open track's verdict row.
  const verdict = document.querySelector("[data-testid=verdict]");
  const heading = verdict.querySelector(".text-sm.font-medium");
  if (state === "sent") {
    verdict.innerHTML = `${heading.outerHTML}<span class="flex flex-wrap items-center gap-2 text-xs text-subtle">${tag("Approved", "success")}<span>sent Dec 24</span></span>`;
    return;
  }
  const line = heading.nextElementSibling;
  if (opt === "A") {
    heading.innerHTML += ` <span class="ml-1">${tag("New mix", "accent")}</span>`;
    line.innerHTML = `You asked for changes on v1. ${link("R.G. replied")}`;
  }
  if (opt === "A") {
    // In one column the link beside the track's heading says there is a reply below.
    const walk = document.createTreeWalker(document.querySelector("main"), NodeFilter.SHOW_TEXT);
    for (let t = walk.nextNode(); t; t = walk.nextNode()) if (t.data === "No comments yet") t.parentElement.innerHTML = t.parentElement.innerHTML.replace("No comments yet", link("1 reply ↓"));
  }
  if (state === "picked") {
    const b = [...verdict.querySelectorAll("button")].find((x) => x.textContent.trim() === "Approve");
    b.className = b.className.replace(/text-muted|text-subtle/g, "") + " bg-success-surface text-success ring-1 ring-inset ring-success-line";
  }
  const thread = window.__thread?.replace(/\d+ min ago|just now/g, "3 h ago");
  const card = document.querySelector("section[aria-label=Comments]");
  if (opt === "A") {
    // The answered thread from v1, under the list's own version heading.
    const note = [...card.querySelectorAll("p")].find((p) => /No comments on v2/.test(p.textContent));
    note.parentElement.innerHTML = `<div class="-mx-4 flex flex-col"><h3 class="border-y border-line bg-surface-sunken px-4 py-2 font-mono text-[11px] leading-4 font-normal tracking-[.06em] text-subtle">V1 · ANSWERED SINCE YOUR REVIEW</h3><ol class="flex flex-col">${thread}</ol></div><p class="-mx-4 border-t border-line px-4 pt-2.5 text-sm text-subtle">No comments on v2 yet.</p>`;
  } else {
    // B: one card under the title with every new mix and its answer.
    const rows = waiting.map((w) => `<li class="flex items-start gap-3 border-t border-line px-4 py-3"><span class="font-mono text-sm text-subtle" style="line-height:22px">${w.no}</span><div class="flex min-w-0 flex-1 flex-col gap-1"><div class="flex items-center justify-between gap-2"><p class="flex flex-wrap items-center gap-2"><span class="font-medium">${w.title}</span>${tag("New mix · v2", "accent")}</p>${w.open ? `<span class="text-sm text-subtle">In the player</span>` : btn("Open")}</div><p class="text-sm text-subtle">You, on v1: “${w.ask}”</p><p class="text-sm text-muted"><span class="font-medium text-foreground">R.G.</span> replied: “${w.reply}”</p></div></li>`).join("");
    const h1 = document.querySelector("h1").parentElement;
    h1.insertAdjacentHTML("afterend", `<section class="rounded-card border border-line bg-surface"><h2 class="px-4 py-3 text-heading font-semibold">New since your review</h2><ul>${rows}</ul></section>`);
  }
}

// --- The studio (#454, #956) -----------------------------------------------------------------------------------------

const PLAYS = {
  "Low Tide": ["Played by J.M. and a guest", "Played", "Played"],
  "Paper Lanterns": ["Played by J.M.", "Played", "Partly played"],
  Glasshouse: ["Partly played by J.M.", "Partly played", "Not played"],
  Northbound: ["Not played", "Not played", "Not played"],
};

function drawProject({ opt, plays, caution, picker }) {
  const phone = innerWidth < 640;
  if (opt === "A") for (const [title, [words]] of Object.entries(plays)) {
    const row = document.querySelector(`table[aria-label=Tracks] tr[aria-label="${title}"]`);
    const sub = row.querySelector("p.truncate");
    // The caution says it for a track approved without a play. On a phone the line wraps instead of cutting off.
    if (!(caution && title === "Northbound")) sub.insertAdjacentHTML("beforeend", ` · ${words}`);
    sub.classList.replace("truncate", "sm:truncate");
  }
  if (opt === "B") {
    const meta = [...document.querySelectorAll("main p")].find((p) => /3 of 4 approved/.test(p.textContent));
    const span = [...meta.querySelectorAll("*")].find((e) => !e.children.length && /3 of 4 approved/.test(e.textContent));
    span.insertAdjacentHTML("afterend", ` · <button id="plays" class="text-foreground underline decoration-line-active underline-offset-4">2 of 4 played</button>`);
    const r = document.getElementById("plays").getBoundingClientRect();
    const cell = (t) => `<td class="py-1.5 pr-3 text-sm ${t === "Played" ? "text-foreground" : "text-subtle"}">${t}</td>`;
    const width = phone ? innerWidth - 32 : 460;
    document.body.insertAdjacentHTML("beforeend", `<div class="absolute z-40 rounded-card bg-surface-raised p-4 shadow-popover ring-1 ring-line-strong" style="width:${width}px;left:${phone ? 16 : r.left}px;top:${r.bottom + 6 + scrollY}px"><p class="mb-2 text-sm font-medium">Who played the current mixes</p><table class="w-full text-left"><thead class="font-mono text-xs text-subtle"><tr><th class="py-1 pr-3 font-normal">TRACK</th><th class="py-1 pr-3 font-normal">J.M.</th><th class="py-1 font-normal">GUEST</th></tr></thead><tbody>${Object.entries(plays).map(([t, [, a, g]]) => `<tr class="border-t border-line"><td class="py-1.5 pr-3 text-sm font-medium">${t}</td>${cell(a)}${cell(g)}</tr>`).join("")}</tbody></table></div>`);
  }
  if (caution) {
    const row = document.querySelector(`table[aria-label=Tracks] tr[aria-label="Northbound"]`);
    row.querySelector("td p").insertAdjacentHTML("afterend", `<a class="block w-fit max-w-full text-xs text-accent-text underline decoration-accent-line underline-offset-4">Approved, but no play of v1 is recorded. Check with J.M.</a>`);
  }
  if (picker) {
    const opts = [...document.querySelectorAll("[role=option]")];
    const say = ["Partly played by J.M., not by a guest", "Played by J.M. and a guest"];
    opts.forEach((o, i) => {
      o.style.flexWrap = "wrap";
      o.style.rowGap = "0";
      o.insertAdjacentHTML("beforeend", `<span style="padding-left:24px" class="basis-full text-xs text-subtle">${say[i]}</span>`);
    });
  }
}

function drawSingle() {
  const meta = [...document.querySelectorAll("main p")].find((p) => /1 track/.test(p.textContent));
  const walk = document.createTreeWalker(meta, NodeFilter.SHOW_TEXT);
  for (let t = walk.nextNode(); t; t = walk.nextNode()) if (/1 track/.test(t.data)) { t.data = t.data.replace("1 track", "1 track · Played by S.P."); break; }
}

function drawRecord() {
  const e = [...document.querySelectorAll("section[aria-label=Northbound] [data-testid=record-entry] > span")].find((s) => s.textContent.trim() === "Approved");
  e.insertAdjacentHTML("beforeend", `<span class="block text-accent-text">No play of v1 was recorded before this. Check with J.M.</span>`);
}

const ASK = {
  one: [{ title: "Glasshouse", no: "03", client: "J.M.", ask: "Love the space on the chorus vocal, but the snare is poking out here.", reply: "Good catch. Snare is down 1.5 dB in the choruses on v2, and the vocal sits a touch further forward." }],
  several: [
    { title: "Undertow", no: "02", client: "K.T.", ask: "Can the bass come up in the verse?", reply: "Bass is up 1 dB in both verses on v2." },
    { title: "Salt Road", no: "04", client: "K.T.", ask: "The ending cuts off a bit early for me.", reply: "Let the last chord ring four more seconds on v2." },
  ],
};
const browser = await chromium.launch();
type Job = { n: string; theme: string; size: string; url: string; as: string; draw?: [unknown, unknown]; thread?: boolean; picker?: boolean; still?: boolean };
const jobs: Job[] = [];
for (const theme of ["dark", "light"]) for (const size of ["desktop", "phone"]) {
  const s = `${size}-${theme}`;
  const add = (n: string, url: string, as: string, draw?: [unknown, unknown], more = {}) => jobs.push({ n: `${n}-${s}`, theme, size, url, as, draw, ...more });
  const at = (k: string, i: number) => `/review/${P[k].id}?track=${P[k].tracks[i].id}`;
  add("landing-today", P.one.link, "client-one", undefined, { still: true });
  add("landing-one", P.one.link, "client-one", [drawLanding, { title: "Paper Lanterns", tracks: ["Glasshouse"], replied: 1 }], { still: true });
  add("landing-two", P.several.link, "client-several", [drawLanding, { title: "Salt and Iron", tracks: ["Undertow", "Salt Road"], replied: 2 }], { still: true });
  add("landing-many", P.several.link, "client-several", [drawLanding, { title: "Salt and Iron", tracks: ["a", "b", "c"], replied: 2 }], { still: true });
  add("review-today", `/review/${P.one.id}`, "client-one");
  const w = (k: "one" | "several", open: number) => ASK[k].map((a, i) => ({ ...a, open: i === open }));
  for (const opt of ["A", "B"]) {
    add(`review-${opt}-one`, at("one", 2), "client-one", [drawReview, { opt, waiting: w("one", 0), approved: 3, state: "waiting" }], { thread: true });
    add(`review-${opt}-several`, at("several", 1), "client-several", [drawReview, { opt, waiting: w("several", 0), approved: 2, state: "waiting" }], { thread: true });
  }
  add("review-A-elsewhere", at("one", 0), "client-one", [drawReview, { opt: "A", waiting: w("one", -1), approved: 3, state: "elsewhere" }]);
  add("review-A-picked", at("several", 1), "client-several", [drawReview, { opt: "A", waiting: w("several", 0), approved: 2, state: "picked" }], { thread: true });
  add("review-A-sent", at("one", 2), "client-one", [drawReview, { opt: "A", waiting: w("one", 0), approved: 3, state: "sent" }]);
  const project = `/projects/${P.one.id}?track=${P.one.tracks[2].id}`;
  add("project-today", project, "state");
  add("project-A", project, "state", [drawProject, { opt: "A", plays: PLAYS, caution: true }]);
  add("project-B", project, "state", [drawProject, { opt: "B", plays: PLAYS, caution: true }]);
  add("project-picker", project, "state", [drawProject, { opt: "A", plays: PLAYS, caution: true, picker: true }], { picker: true });
  add("project-single", `/projects/${P.single.id}`, "state", [drawSingle, null]);
  add("record", `/projects/${P.one.id}/record`, "state", [drawRecord, null]);
}
const todo = jobs.filter((j) => !only || only.test(j.n));
await Promise.all([0, 1, 2].map(async (k) => {
  for (const j of todo.filter((_, i) => i % 3 === k)) {
    const ctx = await browser.newContext({ storageState: `/tmp/wt/${j.as}.json`, ...(j.size === "phone" ? devices["iPhone 13"] : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }) });
    await ctx.addCookies([{ name: "mixdown-theme", value: j.theme, domain: "localhost", path: "/" }]);
    const page = await ctx.newPage();
    await page.goto(`http://localhost:3000${j.url}`);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(400);
    if (j.thread) {
      // The thread as the app draws it, taken from All versions.
      await page.getByRole("button", { name: /^All versions/ }).click();
      await page.evaluate(() => void (window.__thread = document.querySelector("[data-testid=version-group] ol").innerHTML));
      await page.getByRole("button", { name: /^This version/ }).click();
    }
    if (j.picker) await page.getByRole("button", { name: /^Mix version/ }).click();
    await page.evaluate(base);
    if (j.draw) await page.evaluate(j.draw[0], j.draw[1]);
    await page.evaluate(() => document.fonts.ready);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (over > 0) console.log("scrolls sideways", j.n, over);
    await page.evaluate(() => scrollTo(0, 0));
    // What fits on the first screen, then the whole page with the review bar at its end.
    if (/review/.test(j.n)) await page.screenshot({ path: `${OUT}first-${j.n}.png` });
    if (!j.still) {
      const height = await page.evaluate(() => Math.ceil(document.querySelector("main").getBoundingClientRect().bottom + scrollY + 24));
      await page.setViewportSize({ width: page.viewportSize().width, height: Math.max(height, page.viewportSize().height) });
    }
    await page.screenshot({ path: `${OUT}${j.n}.png` });
    await ctx.close();
  }
}));
await browser.close();
console.log(todo.length, "frames");
