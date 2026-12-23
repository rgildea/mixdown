// #920 mockups: the real pages on the local stack (seed.spec.ts made the projects), each option drawn by changing
// their markup. Nothing here ships. Run: node mock.mjs [filter]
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
  const tones = {
    neutral: "bg-surface-raised text-muted ring-line-strong",
    success: "bg-success-surface text-success ring-success-line",
    danger: "bg-danger-surface text-danger-strong ring-danger-line",
    accent: "bg-accent-surface text-accent-text ring-accent-line",
  };
  window.tag = (t, tone) => `<span class="inline-flex min-h-5 items-center whitespace-nowrap rounded-control px-1.5 text-xs font-medium leading-4 ring-1 ring-inset ${tones[tone]}">${t}</span>`;
  const b = "inline-flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-control h-control px-4 text-sm font-medium";
  window.btn = (t, primary) => `<a class="${b} ${primary ? "bg-primary text-on-primary" : "bg-surface text-foreground ring-1 ring-line-strong ring-inset"}">${t}</a>`;
  window.link = (t) => `<a class="text-foreground underline decoration-line-strong underline-offset-4">${t}</a>`;
}

function drawList(opt) {
  const rows = {
    changes: ["Changes requested", "danger", `Next: new mixes for 2 tracks <span class="whitespace-nowrap">· <span class="font-medium text-accent-text">3 open comments</span></span>`, "2 h ago"],
    approved: ["Approved", "success", opt === "A" ? "Next: release the files, locked until paid" : "Next: release the files", "1 d ago"],
    claimed: ["Waiting for payment", "accent", "Next: check the payment · client says they've paid", "1 h ago"],
    draft: ["Draft", "neutral", "Next: share it with your client", "3 d ago"],
    review: ["In review", "neutral", "Opened 3 h ago · 2 of 4 approved", "3 h ago"],
    unopened: ["In review", "neutral", "Not opened yet", "20 h ago"],
    payment: ["Waiting for payment", "accent", "Files unlock when you mark it paid", "4 d ago"],
    delivered: ["Delivered", "success", "", "Dec 12"],
  };
  const byTitle = { changes: "Paper Lanterns", approved: "Glass and Wire", draft: "Harbour Lights", review: "Salt and Iron", unopened: "Northbound", payment: "Slow Burn", delivered: "Winter Sessions", claimed: "Long Exposure" };
  const groups = [["Your turn", opt === "A" ? ["claimed", "changes", "approved", "draft"] : ["changes", "approved", "draft"]], ["Client's turn", ["review", "unopened", "payment"]], ["Delivered", ["delivered"]]];
  const table = document.querySelector('table[aria-label="Projects"]');
  const B = opt === "B";
  table.querySelector("thead tr").innerHTML =
    `<th class="px-4 py-2 font-normal">PROJECT</th><th class="px-4 py-2 font-normal max-sm:hidden" style="width:${B ? 300 : 340}px">STAGE</th><th class="w-28 px-4 py-2 font-normal max-sm:hidden">UPDATED</th>` +
    (B ? `<th class="px-4 py-2 font-normal max-sm:hidden" style="width:150px"></th>` : "");
  const old = table.querySelector("tbody");
  const src = new Map([...old.querySelectorAll("tr")].map((r) => [r.getAttribute("aria-label"), r]));
  // #728's state, on a copy of the Waiting for payment row.
  const copy = src.get("Slow Burn").cloneNode(true);
  copy.setAttribute("aria-label", "Long Exposure");
  copy.querySelector("a").textContent = "Long Exposure";
  copy.querySelector("[data-testid=project-meta]").firstElementChild.textContent = "Ada Vale";
  src.set("Long Exposure", copy);
  const todo = {
    changes: [["01", "Low Tide", "2 open comments"], ["05", "Coda", "1 open comment"]],
  };
  const actions = { approved: "Release files", draft: "Share" };
  for (const [name, keys] of groups) {
    const body = document.createElement("tbody");
    body.innerHTML = `<tr class="border-t border-line bg-surface-sunken"><th scope="rowgroup" colspan="4" class="px-4 py-2 text-left text-sm font-medium ${name === "Your turn" ? "text-foreground" : "text-subtle"}">${name} <span class="ml-1 font-mono text-xs font-normal text-subtle">${keys.length}</span></th></tr>`;
    for (const k of keys) {
      const r = src.get(byTitle[k]);
      const [stage, tone, next, when] = rows[k];
      const [cell] = r.children;
      const meta = cell.querySelector("[data-testid=project-meta]");
      const count = meta.querySelector(".sm\\:hidden");
      meta.innerHTML = `<span class="min-w-0 truncate">${meta.firstElementChild.textContent}</span><span class="shrink-0">· ${count.textContent.replace("·", "")}</span>`;
      const nextLine = B && k === "changes" ? `<span class="font-medium text-accent-text">3 open comments</span>` : B && actions[k] ? "" : next;
      cell.querySelector("div.sm\\:hidden").outerHTML = "";
      const phone = document.createElement("div");
      phone.className = "mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 sm:hidden";
      phone.innerHTML = tag(stage, tone) + (nextLine ? `<span class="text-xs text-subtle">${nextLine}</span>` : "") + (B && actions[k] ? `<span class="ml-auto">${btn(actions[k])}</span>` : "");
      cell.querySelector(".flex-1").append(phone);
      while (r.children.length > 1) r.lastElementChild.remove();
      r.insertAdjacentHTML("beforeend",
        `<td class="px-4 py-2.5 max-sm:hidden"><div class="flex flex-col items-start gap-1">${tag(stage, tone)}${nextLine ? `<span class="text-xs text-subtle">${nextLine}</span>` : ""}</div></td>` +
        `<td class="px-4 py-2.5 text-sm whitespace-nowrap text-subtle max-sm:hidden">${when}</td>` +
        (B ? `<td class="px-4 py-2.5 text-right max-sm:hidden">${actions[k] ? btn(actions[k]) : ""}</td>` : ""));
      body.append(r);
      if (B && todo[k])
        body.insertAdjacentHTML("beforeend", `<tr><td colspan="4" class="px-4" style="padding-bottom:12px"><ul class="flex flex-col rounded-control border border-line max-sm:ml-0" style="margin-left:${innerWidth < 640 ? 0 : 48}px">${todo[k]
          .map(([n, t, c], i) => `<li class="flex items-center gap-3 px-3 py-2 text-sm ${i ? "border-t border-line" : ""}"><span class="font-mono text-subtle">${n}</span><span class="min-w-0 flex-1 truncate">${link(t)}<span class="text-subtle max-sm:hidden"> · J.M. asked for changes on v1</span></span><span class="whitespace-nowrap font-medium text-accent-text text-xs">${c}</span></li>`)
          .join("")}</ul></td></tr>`);
    }
    table.append(body);
  }
  old.remove();
}

function drawProject([opt, key]) {
  const S = {
    draft: ["Draft", "neutral", "Your turn", `share it with your client.`, 0, "Share"],
    unopened: ["In review", "neutral", "Client's turn", "Not opened yet. Shared 20 h ago.", 1],
    review: ["In review", "neutral", "Client's turn", "Opened 3 h ago.", 1],
    changes: ["Changes requested", "danger", "Your turn", `upload new mixes of ${link("Low Tide")} and ${link("Coda")}.`, 1, "Go to Low Tide"],
    approved: ["Approved", "success", "Your turn", "release the files.", 2, "Release files"],
    "approved-pay": ["Approved", "success", "Your turn", "release the files. They stay locked until you mark it paid.", 2, "Release files"],
    claimed: ["Waiting for payment", "accent", "Your turn", "your client says they've paid.", 3, "Mark as paid"],
    payment: ["Waiting for payment", "accent", "Client's turn", `Files unlock when you mark it paid.`, 3, "Mark as paid"],
    delivered: ["Delivered", "success", "Done", "Files released Dec 12.", 3, "View delivery"],
  }[key];
  const [stage, tone, turn, text, step, action] = S;
  const main = document.querySelector("main");
  const h1 = main.querySelector("h1");
  const meta = h1.nextElementSibling;
  // One status on the page: the stage takes the place of the delivery tag, and of a single's own status and count.
  for (const e of [...meta.children].slice(1)) {
    const album = !/· 1 track/.test(meta.textContent);
    if (e.matches("a[href*=delivery], [data-testid=track-status]") || (/approved/.test(e.textContent) && (!album || key === "draft"))) e.remove();
  }
  const row = h1.parentElement.nextElementSibling;
  const yours = turn === "Your turn";
  const sentence = yours ? `<span class="font-medium text-foreground">${turn}:</span> ${text}` : `<span class="font-medium text-foreground">${turn}.</span> ${text}`;
  if (opt === "A") {
    const more = { claimed: ` ${link("Mark as paid or withdraw")}`, payment: ` ${link("Mark as paid or withdraw")}`, delivered: ` ${link("View delivery")}` }[key] ?? "";
    h1.insertAdjacentHTML("afterend", `<p class="flex flex-wrap items-center gap-x-2 gap-y-1 text-base text-muted" style="margin:4px 0">${tag(stage, tone)}<span>${sentence}${more}</span></p>`);
    return;
  }
  // B: the strip takes the next step's button out of the header.
  for (const b of row.querySelectorAll(":scope > a, :scope > button")) {
    if ((key === "approved" && /Release files/.test(b.textContent)) || (key === "draft" && /^Share/.test(b.textContent.trim()))) b.remove();
  }
  const phone = innerWidth < 640;
  const names = ["Draft", "In review", "Approved", "Delivered"];
  if (step === 1 || step === 3) names[step] = stage;
  const rail = names.map((n, i) => {
    const now = i === step, past = i < step;
    return `<li class="flex min-w-0 flex-col gap-2 ${phone && i === 3 ? "items-end" : ""} ${phone ? (now ? "" : "text-transparent") : ""}" style="flex:1"><span class="h-1 rounded-marker" style="width:100%;background:var(${now ? "--foreground" : past ? "--line-active" : "--line"})"></span><span class="text-xs whitespace-nowrap ${phone && !now ? "sr-only" : now ? "font-medium text-foreground" : "text-subtle"}">${past ? "✓ " : ""}${n}</span></li>`;
  }).join("");
  const isPrimary = key === "draft" || key === "approved";
  h1.parentElement.parentElement.insertAdjacentHTML("afterend",
    `<section class="flex flex-col gap-3 rounded-card border border-line bg-surface p-4"><ol class="flex gap-2">${rail}</ol><div class="flex flex-wrap items-center justify-between gap-3" style="min-height:36px"><p class="text-base text-muted">${sentence}</p>${action ? btn(action, isPrimary) : ""}</div></section>`);
}

const browser = await chromium.launch();
const jobs = [];
for (const theme of ["dark", "light"]) for (const size of ["desktop", "phone"]) {
  for (const o of ["today", "A", "B"]) jobs.push({ n: `list-${o}-${size}-${theme}`, theme, size, url: "/projects", draw: o === "today" ? null : [drawList, o] });
  for (const k of Object.keys(P)) for (const o of ["A", "B"]) jobs.push({ n: `project-${o}-${k}-${size}-${theme}`, theme, size, url: `/projects/${P[k].id}`, draw: [drawProject, [o, k]] });
  // Payment required, and the client's "I've paid" (#728): only on the picked option.
  for (const [k, page] of [["approved-pay", "approved"], ["claimed", "payment"]]) jobs.push({ n: `project-A-${k}-${size}-${theme}`, theme, size, url: `/projects/${P[page].id}`, draw: [drawProject, ["A", k]] });
}
const todo = jobs.filter((j) => !only || only.test(j.n));
await Promise.all([0, 1, 2].map(async (w) => {
  for (const j of todo.filter((_, i) => i % 3 === w)) {
    const ctx = await browser.newContext({ storageState: "/tmp/wt/state.json", ...(j.size === "phone" ? devices["iPhone 13"] : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }) });
    await ctx.addCookies([{ name: "mixdown-theme", value: j.theme, domain: "localhost", path: "/" }]);
    const page = await ctx.newPage();
    await page.goto(`http://localhost:3000${j.url}`);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(400);
    await page.evaluate(base);
    if (j.draw) await page.evaluate(j.draw[0], j.draw[1]);
    await page.evaluate(() => document.fonts.ready);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (over > 0) console.log("scrolls sideways", j.n, over);
    await page.screenshot({ path: `${OUT}${j.n}.png`, fullPage: true });
    await ctx.close();
  }
}));
await browser.close();
console.log(todo.length, "frames");
