// Sprint 12 mockup pass (#528): every frame, in dark and light, desktop (1280) and phone (iPhone 13).
// Usage: node mock.mjs <out-dir> [frame-name-filter]
import { chromium, open, P, S, C, id, out } from "./common.mjs";
import * as F from "./fragments.mjs";

const dir = out(process.argv[2] ?? "/tmp/mk528");
const only = process.argv[3];
const reviewUrl = "/review/" + id(P.album);

// ---------- page helpers (run in the browser) ----------
async function css(p) { await p.addStyleTag({ content: F.EXTRA_CSS }); }

// Header actions on the studio's project page: Release files joins Share (#103).
const releaseButton = (p, { released = false } = {}) => p.evaluate((released) => {
  const add = [...document.querySelectorAll("main a, main button")].find((b) => b.textContent.trim() === "Add track");
  const btn = document.createElement("span");
  if (released) { btn.className = "mk-btn"; btn.innerHTML = `<span class="mk-greendot"></span>Delivered`; }
  else { btn.className = "mk-btn p"; btn.textContent = "Release files"; }
  add.before(btn);
  // One amber action per view: on a project with approvals, Release files takes it and Add track steps down.
  add.className = add.className.replace("bg-primary", "bg-surface").replace("text-on-primary", "text-foreground") + " mk-btn";
  add.style.background = "var(--surface)"; add.style.color = "var(--foreground)"; add.style.boxShadow = "inset 0 0 0 1px var(--line-strong)";
}, released);

// Opens the page's Share dialog and swaps its contents (the real dialog: scrim, sheet on a phone).
async function dialog(p, html, width = 560) {
  await p.getByRole("button", { name: /^Share/ }).click();
  await p.waitForTimeout(300);
  await p.evaluate(({ html, width }) => {
    const d = document.querySelector("dialog[open]");
    d.innerHTML = `<div class="mk-col" style="gap:14px">${html}</div>`;
    if (window.innerWidth >= 640) d.style.width = width + "px";
    else { d.style.maxHeight = "92vh"; }
    d.scrollTop = 0;
  }, { html, width });
  await p.waitForTimeout(200);
}

// Rows of the studio's track sheet.
const rowSet = (p, fn, arg) => p.evaluate(({ fn, arg }) => {
  const rows = [...document.querySelectorAll('table[aria-label="Tracks"] tbody tr')];
  const row = (t) => rows.find((r) => r.querySelector("td:nth-child(3)")?.textContent.includes(t));
  const vis = (el) => el && el.offsetParent !== null && getComputedStyle(el).display !== "none" && getComputedStyle(el).visibility !== "hidden";
  // eslint-disable-next-line no-new-func
  new Function("row", "vis", "arg", fn)(row, vis, arg);
}, { fn, arg });

// ---------- frames ----------
const frames = [];
const frame = (name, opts, fn) => frames.push({ name, ...opts, fn });

// #455: the upload row while the preview copy is made. A = copy first, then upload (as AIFF does today);
// B = the original uploads first and plays at once, then the copy is made and uploaded.
for (const v of ["A", "B"]) {
  frame(`455-upload-${v}`, { state: S, url: P.album, phones: true }, async (p) => {
    await rowSet(p, `
      const r = row("Low Tide");
      const status = r.querySelector("td:nth-child(5)");
      const target = vis(status) ? status : r.querySelector("td:nth-child(3)");
      const v = r.querySelector("td:nth-child(4)"); if (v) v.textContent = "v4";
      const html = arg === "A"
        ? '<div class="mk-col" style="gap:4px;margin-top:6px"><div class="mk-bar"><i style="width:42%"></i></div><span class="mk-muted" style="font-size:13px">Making a preview copy… 42%</span><span class="mk-xs">Then v4 uploads. About 6 s left. Keep this tab open.</span></div>'
        : '<div class="mk-col" style="gap:4px;margin-top:6px"><div class="mk-row" style="gap:6px"><span class="mk-tag">v4 uploaded</span></div><div class="mk-bar"><i style="width:42%"></i></div><span class="mk-muted" style="font-size:13px">Making a preview copy… 42%</span><span class="mk-xs">v4 plays now. The copy is for clients on Preview. Keep this tab open.</span></div>';
      if (target === status) status.innerHTML = html; else target.insertAdjacentHTML("beforeend", html);
      const act = [...r.querySelectorAll("button")].find((b) => /^Upload/.test(b.getAttribute("aria-label") ?? b.textContent)); if (act) act.style.visibility = "hidden";
    `, v);
  });
}

// #455: a version left without its preview copy (the tab closed before it was made), with the retry on its row.
frame(`455-copy-missing`, { state: S, url: P.album, phones: true }, async (p) => {
  await rowSet(p, `
    const r = row("Low Tide");
    const status = r.querySelector("td:nth-child(5)");
    const target = vis(status) ? status : r.querySelector("td:nth-child(3)");
    const v = r.querySelector("td:nth-child(4)"); if (v) v.textContent = "v4";
    const html = '<div class="mk-col" style="gap:6px;margin-top:6px"><div class="mk-row" style="gap:8px;flex-wrap:wrap"><span class="mk-tag a">Preview copy missing</span><span class="mk-btn sm">Make it now</span></div><span class="mk-xs">The tab closed before the v4 preview copy was made. Clients on a Preview project cannot play v4 until it is.</span></div>';
    if (target === status) status.innerHTML = html; else target.insertAdjacentHTML("beforeend", html);
  `);
});

// #427: the first-share questions on a project never shared.
for (const [n, o] of Object.entries({
  unanswered: {},
  "paid-preview": { q1: "yes" },
  "paid-lossless": { q1: "yes", lossless: true },
  "free-downloads": { q1: "no", dl: true },
})) {
  frame(`427-first-share-${n}`, { state: S, url: P.draft, phones: true }, async (p) => dialog(p, F.firstShareBody(o)));
}
// #427: the same questions in the live link's dialog, editable later.
frame(`427-share-live`, { state: S, url: P.album, phones: true }, async (p) => {
  await p.getByRole("button", { name: /^Share/ }).click();
  await p.waitForTimeout(300);
  await p.evaluate((html) => {
    const d = document.querySelector("dialog[open]");
    const emails = d.querySelector('section[aria-label="New-version emails"]');
    emails.previousElementSibling.insertAdjacentHTML("beforebegin", `<div class="mk-rule" style="margin:4px -20px"></div>${html}`);
    d.querySelector('[aria-label="Share link"]')?.blur();
  }, F.accessBlock({ q1: "no", title: "What clients get before release" }));
});

// #427: downloads can't be turned on while a delivery that needs payment is unpaid (ADR 0025).
frame(`427-share-live-unpaid`, { state: S, url: P.album, phones: true }, async (p) => {
  await p.getByRole("button", { name: /^Share/ }).click();
  await p.waitForTimeout(300);
  await p.evaluate((html) => {
    const d = document.querySelector("dialog[open]");
    const emails = d.querySelector('section[aria-label="New-version emails"]');
    emails.previousElementSibling.insertAdjacentHTML("beforebegin", `<div class="mk-rule" style="margin:4px -20px"></div>${html}`);
    d.querySelector('[aria-label="Share link"]')?.blur();
  }, F.accessBlock({ q1: "yes", lossless: true, unpaid: true, title: "What clients get before release" }));
});

// #427: the client's player per mode. Open is today's page (Download shown).
for (const mode of ["listen", "preview"]) {
  frame(`427-client-${mode}`, { state: C, url: reviewUrl, phones: true }, async (p) => {
    await p.evaluate(({ mode, line }) => {
      const mix = document.querySelector('section[aria-label="Mix"]');
      [...mix.querySelectorAll("a, button")].filter((b) => /Download/.test(b.textContent + (b.getAttribute("aria-label") ?? ""))).forEach((b) => b.classList.add("mk-hidden"));
      if (mode === "preview") {
        const details = mix.children[1];
        [...details.querySelectorAll("span, button")].filter((s) => s.textContent.trim() === "MP3").forEach((s) => { s.textContent = "Preview 192k"; });
        details.insertAdjacentHTML("afterend", line);
      }
    }, { mode, line: F.previewLine });
  });
}

// #103 + #358: the release, as a dialog (A) or its own page (B).
const releaseVariants = {
  ready: { extras: "done", payment: "free" },
  nochoice: { extras: "done", payment: null },
  uploading: { extras: "busy", payment: "free" },
  picker: { extras: "done", payment: "free", menu: true },
  open: { extras: "done", payment: "free", mode: "open" },
};
for (const [n, o] of Object.entries(releaseVariants)) {
  if (n !== "open") frame(`103-release-A-dialog-${n}`, { state: S, url: P.album, phones: n !== "picker", h: n === "uploading" ? 1300 : 1200 }, async (p) => {
    await releaseButton(p);
    await dialog(p, F.releaseIntro + `<div class="mk-rule"></div>` + F.releaseBody(o), 680);
  });
  frame(`103-release-B-page-${n}`, { state: S, url: P.album, phones: n !== "picker" && n !== "open", full: true }, async (p) => {
    await p.evaluate(({ body }) => {
      const main = document.querySelector("main");
      // A dense page that isn't two panes: the one-column 960 px layout, header included (RG's rule, #533).
      document.querySelectorAll('[class*="max-w-wide"]').forEach((el) => { el.style.maxWidth = "960px"; });
      main.innerHTML = `<div class="mk-col" style="gap:4px"><a class="mk-sub" style="font-size:14px">← Paper Lanterns</a>
        <h1 class="text-title font-semibold">Release files</h1>
        <p class="mk-sub">The Hollow Pines · for J.M. · what they can download from the review link once you release. 4 of 5 tracks are approved.</p></div>
        <div class="mk-card mk-col" style="gap:14px;padding:20px;margin-top:20px">${body}</div>`;
    }, { body: F.releaseBody(o) });
  });
}
// #103: after release.
frame(`103-released-A-dialog`, { state: S, url: P.album, phones: true }, async (p) => {
  await releaseButton(p, { released: true });
  await dialog(p, `<div class="mk-col" style="gap:4px"><h2 class="mk-h2">Delivery</h2><p class="mk-sub">What J.M. can download from the review link.</p></div>` + F.releasedBody(), 640);
});
frame(`103-released-B-page`, { state: S, url: P.album, phones: true, full: true }, async (p) => {
  await p.evaluate(({ body }) => {
    const main = document.querySelector("main");
    document.querySelectorAll('[class*="max-w-wide"]').forEach((el) => { el.style.maxWidth = "960px"; });
    main.innerHTML = `<div class="mk-col" style="gap:4px"><a class="mk-sub" style="font-size:14px">← Paper Lanterns</a>
      <h1 class="text-title font-semibold">Delivery</h1><p class="mk-sub">The Hollow Pines · for J.M.</p></div>
      <div class="mk-card mk-col" style="gap:14px;padding:20px;margin-top:20px">${body}</div>`;
  }, { body: F.releasedBody() });
});

// #103: the project page. "Deliver v3 instead of approved v2" right after the upload, then the released state.
frame(`103-deliver-instead`, { state: S, url: P.album, phones: true }, async (p) => {
  await releaseButton(p);
  await rowSet(p, `
    const r = row("Low Tide");
    const status = r.querySelector("td:nth-child(5)");
    const cols = r.children.length;
    const tr = document.createElement("tr");
    tr.innerHTML = '<td colspan="' + cols + '" style="padding:0 16px 14px 92px"><div class="mk-warn" style="justify-content:space-between;flex-wrap:wrap;gap:8px 16px"><span style="display:flex;gap:8px">' + arg + '<span>J.M. approved v2, and v3 just uploaded. Is v3 the file to deliver in v2\\'s place (a re-render, new tags), or a new mix for review?</span></span><span class="mk-row" style="gap:12px;margin-left:auto"><a class="mk-a" style="font-size:13px">New mix for review</a><span class="mk-btn sm">Deliver v3 instead of v2</span></span></div></td>';
    if (window.innerWidth < 640) tr.firstElementChild.style.padding = "0 12px 14px 12px";
    r.after(tr);
  `, (await import("./common.mjs")).ICON.warn);
});
frame(`103-released-page`, { state: S, url: P.album, phones: true }, async (p) => {
  await releaseButton(p, { released: true });
  await p.evaluate(() => {
    const meta = document.querySelector("main h1").nextElementSibling;
    meta.insertAdjacentHTML("beforeend", ` · <span class="mk-tag s" style="vertical-align:1px">Delivered Dec 5</span>`);
    // A delivery render isn't the current version (recommended): the player's picker names it as the render.
    const cur = [...document.querySelectorAll('section[aria-label="Mix"] span')].find((s) => s.textContent.trim() === "Current");
    if (cur) cur.textContent = "Delivery render";
  });
  await rowSet(p, `
    const set = (t, v, html) => { const r = row(t); const s = r.querySelector("td:nth-child(5)"); const vv = r.querySelector("td:nth-child(4)"); if (vv && v) vv.textContent = v; if (vis(s)) s.innerHTML = html; else r.querySelector("td:nth-child(3)").insertAdjacentHTML("beforeend", '<div style="margin-top:4px">' + html + '</div>'); return r; };
    set("Low Tide", "v2", '<span class="mk-tag s">Delivered v3</span> <span class="mk-xs">for approved v2</span>');
    const pl = set("Paper Lanterns", "v3", '<span class="mk-tag s">Delivered v2</span> <span class="mk-tag">v3 in review</span>');
    set("Glasshouse", null, '<span class="mk-tag s">Delivered v1</span>');
    set("Northbound", null, '<span class="mk-tag s">Delivered v1</span>');
    set("Coda", null, '<span class="mk-tag s">Delivered v1</span> <span class="mk-tag d">Changes requested</span>');
    const tr = document.createElement("tr");
    tr.innerHTML = '<td colspan="' + pl.children.length + '" style="padding:0 16px 12px 92px"><p class="mk-note a">v3 is newer than delivered v2. <a class="mk-a" style="font-size:13px">Release again</a> to send it.</p></td>';
    if (window.innerWidth < 640) tr.firstElementChild.style.padding = "0 12px 12px 12px";
    pl.after(tr);
    // Coda's "asked for changes" line stays as it is.
  `);
});

// #359: the client's review page with the delivery.
for (const st of ["released", "paid", "withdrawn"]) {
  frame(`359-client-${st}`, { state: C, url: reviewUrl, phones: true }, async (p) => {
    await p.evaluate((html) => {
      const mix = document.querySelector('section[aria-label="Mix"]');
      mix.insertAdjacentHTML("beforebegin", html);
    }, F.clientDelivery(st));
  });
}

// ---------- run ----------
const browser = await chromium.launch();
for (const f of frames) {
  if (only && !f.name.includes(only)) continue;
  for (const theme of ["dark", "light"]) {
    for (const phone of f.phones ? [false, true] : [false]) {
      const { ctx, p } = await open(browser, { state: f.state, url: f.url, phone, theme, h: f.h ?? 900 });
      await css(p);
      await f.fn(p);
      await p.mouse.move(0, 0);
      await p.waitForTimeout(250);
      const file = `${dir}/${f.name}-${phone ? "phone" : "desktop"}-${theme}.png`;
      const dh = await p.evaluate(() => { const d = document.querySelector("dialog[open]"); if (!d) return 0; d.style.maxHeight = "none"; return d.scrollHeight; });
      const isDialog = dh > 0;
      if (isDialog) { const vs = p.viewportSize(); if (dh + 80 > vs.height) { await p.setViewportSize({ width: vs.width, height: dh + 80 }); await p.waitForTimeout(200); } }
      await p.screenshot({ path: file, fullPage: !isDialog });
      console.log(file);
      await ctx.close();
    }
  }
}
await browser.close();
