// #541 mockups: the real pages (local stack, seeded by seed.spec.ts and walked by walk.mjs) with injected markup in the
// design tokens. Usage: node mock.mjs <out-dir> [filter]. Copy is a proposal, in our own words.
import { chromium, devices } from "/home/user/mixdown/node_modules/playwright/index.mjs";
import { readFileSync, mkdirSync } from "node:fs";
import { CSS, ICON } from "/home/user/mixdown/docs/specs/528-delivery/scripts/common.mjs";
const B = "http://localhost:3000", O = "/tmp/s541/";
const P = JSON.parse(readFileSync(O + "paths.json"));
const ST = { studio: O + "state.json", album: O + "client-state.json", single: O + "client2-state.json" };
const dir = process.argv[2] ?? "/tmp/s541/mk"; mkdirSync(dir, { recursive: true });
const only = process.argv[3];
const PHONE = devices["iPhone 13"];
const browser = await chromium.launch();

async function open({ who, url, phone, theme }) {
  const ctx = await browser.newContext({ ...(phone ? { ...PHONE, deviceScaleFactor: 2 } : { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 }), storageState: who ? ST[who] : undefined });
  await ctx.addCookies([{ name: "mixdown-theme", value: theme, url: B }]);
  const p = await ctx.newPage();
  await p.goto(B + url, { waitUntil: "networkidle" });
  await p.addStyleTag({ content: CSS + EXTRA });
  await p.waitForTimeout(900);
  return { ctx, p };
}
const EXTRA = `
.mk-banner{display:flex;align-items:center;gap:16px;border-radius:10px;padding:14px 16px;border:1px solid var(--success-line);background:var(--success-surface)}
.mk-banner.a{border-color:var(--accent-line);background:var(--accent-surface)}
.mk-dlcell{display:inline-flex;align-items:center;justify-content:center;width:36px;height:30px;border-radius:6px;box-shadow:inset 0 0 0 1px var(--line-strong);background:var(--surface);color:var(--foreground)}
.mk-ok{color:var(--success)}
`;
const frames = [];
const frame = (name, opts, fn) => frames.push({ name, ...opts, fn });

const reviewAlbum = "/review/" + P.album.split("/").pop();
const reviewSingle = "/review/" + P.single.split("/").pop();
const ALBUM_FILES = [["01", "Low Tide", "low_tide_master_gapless.mp3", "5.5 MB"], ["02", "Paper Lanterns", "paper_lanterns_mix1.mp3", "5.5 MB"], ["03", "Glasshouse", "glasshouse_mix1.mp3", "5.5 MB"], ["04", "Northbound", "northbound_mix1.mp3", "5.5 MB"], ["05", "Coda", "coda_rough.mp3", "5.5 MB"]];
const EXTRAS = [["credits.pdf", "176 KB"], ["artwork_3000px.png", "2.3 MB"]];

// ---- Client, option A: one Files card as the page's lead once released, Download all, the review folded away. ----
frame("A-client-released", { who: "album", url: reviewAlbum, phones: true }, async (p) => {
  await p.evaluate(({ ICON, files, extras }) => {
    const card = document.querySelector('[data-testid="delivery-files"]');
    const rows = files.map(([n, t, f, s]) => `<li class="mk-row" style="gap:16px;border-top:1px solid var(--line);padding:10px 16px"><span class="mk-mono mk-sub" style="width:24px">${n}</span><span class="mk-col" style="flex:1;min-width:0;gap:2px"><span>${t}</span><span class="mk-mono mk-xs mk-ellip">${f}</span></span><span class="mk-mono mk-xs">${s}</span><span class="mk-btn sm icon" style="width:36px">${ICON.down}</span></li>`).join("")
      + extras.map(([f, s]) => `<li class="mk-row" style="gap:16px;border-top:1px solid var(--line);padding:10px 16px"><span style="width:24px;color:var(--subtle)">${ICON.file}</span><span class="mk-mono mk-ellip" style="flex:1;font-size:14px">${f}</span><span class="mk-mono mk-xs">${s}</span><span class="mk-btn sm icon" style="width:36px">${ICON.down}</span></li>`).join("");
    card.innerHTML = `<div class="mk-col" style="gap:10px;padding:16px">
      <div class="mk-row" style="gap:12px;justify-content:space-between;flex-wrap:wrap">
        <div class="mk-col" style="gap:2px"><div class="mk-row" style="gap:8px"><h2 class="mk-h2">Your files are ready</h2><span class="mk-tag s">Released Dec 7</span></div>
        <span class="mk-sub">Northside Studio · 5 tracks and 2 extra files, 30 MB</span></div>
        ${innerWidth >= 640 ? `<span class="mk-btn p">${ICON.down} Download all (30 MB)</span>` : ""}
      </div>
      <p class="mk-xs">${innerWidth >= 640 ? "One zip, saved straight to your computer. Or take the files one at a time below." : "On a phone, save the files one at a time. Download all is on a computer."}</p></div>
      <ol>${rows}</ol>
      <p class="mk-xs" style="border-top:1px solid var(--line);padding:10px 16px">Each approved track is exactly the file you approved: checksums are on the <u>approval record</u>.</p>`;
    // The card leads the page, above the track heading: it's about the project, not the selected track.
    const heading = [...document.querySelectorAll("main *")].find((e) => e.children.length > 0 && /Track 1 of 5/.test(e.textContent) && /Low Tide/.test(e.textContent) && e.getBoundingClientRect().height < 60);
    if (heading) { card.style.marginBottom = "8px"; heading.before(card); }
    // The player's own Download goes: the files are in the card above.
    [...document.querySelectorAll("button, a")].filter((b) => b.textContent.trim() === "Download").forEach((b) => b.classList.add("mk-hidden"));
    // Your review folds to one line once files are out.
    const rev = [...document.querySelectorAll("section")].find((s) => s.getAttribute("aria-label") === "Your review");
    if (rev) rev.innerHTML = `<div class="mk-row" style="gap:12px;justify-content:space-between;flex-wrap:wrap"><div class="mk-col" style="gap:2px"><h2 class="mk-h3">Your review</h2><span class="mk-sub">You approved 4 tracks and asked for changes on Coda, Dec 7.</span></div><span class="mk-a">Change your review</span></div>`;
  }, { ICON, files: ALBUM_FILES, extras: EXTRAS });
});

// ---- Client, option B: no separate card; the track sheet carries the files. ----
frame("B-client-released", { who: "album", url: reviewAlbum, phones: true }, async (p) => {
  await p.evaluate(({ ICON, extras }) => {
    const card = document.querySelector('[data-testid="delivery-files"]');
    card.outerHTML = `<div class="mk-banner"><div class="mk-col" style="flex:1;gap:2px"><span class="mk-h3">Your files are ready</span><span class="mk-sub">Released by Northside Studio, Dec 7 · 7 files, 30 MB. Each track's file is in its row below${innerWidth >= 640 ? "" : "; Download all is on a computer"}.</span></div>${innerWidth >= 640 ? `<span class="mk-btn p">${ICON.down} Download all</span>` : ""}</div>`;
    [...document.querySelectorAll("button, a")].filter((b) => b.textContent.trim() === "Download").forEach((b) => b.classList.add("mk-hidden"));
    const table = document.querySelector('table[aria-label="Tracks"]');
    table.querySelectorAll("tbody tr").forEach((r) => { const td = [...r.children].reverse().find((c) => c.getBoundingClientRect().width > 30 && getComputedStyle(c).visibility !== "hidden"); const inner = document.createElement("div"); inner.className = innerWidth < 640 ? "mk-col" : "mk-row"; inner.style.gap = innerWidth < 640 ? "8px" : "12px"; if (innerWidth < 640) inner.style.alignItems = "flex-end"; inner.append(...td.childNodes); const sp = document.createElement("span"); sp.style.marginLeft = "auto"; sp.innerHTML = `<span class="mk-dlcell" title="Download">${ICON.down}</span>`; inner.append(sp); td.append(inner); });
    const wrap = table;
    const ex = document.createElement("div");
    ex.innerHTML = `<div style="border-top:1px solid var(--line);padding:10px 16px" class="mk-mono mk-xs">EXTRA FILES</div>` + extras.map(([f, s]) => `<div class="mk-row" style="gap:14px;border-top:1px solid var(--line);padding:10px 16px"><span style="color:var(--subtle)">${ICON.file}</span><span class="mk-mono mk-ellip" style="flex:1;font-size:14px">${f}</span><span class="mk-mono mk-xs">${s}</span><span class="mk-dlcell">${ICON.down}</span></div>`).join("");
    wrap.after(ex);
    const rev = [...document.querySelectorAll("section")].find((s) => s.getAttribute("aria-label") === "Your review");
    if (rev) rev.innerHTML = `<div class="mk-row" style="gap:12px;justify-content:space-between;flex-wrap:wrap"><div class="mk-col" style="gap:2px"><h2 class="mk-h3">Your review</h2><span class="mk-sub">You approved 4 tracks and asked for changes on Coda, Dec 7.</span></div><span class="mk-a">Change your review</span></div>`;
  }, { ICON, extras: EXTRAS });
});

// ---- Client, locked until paid (one treatment): the player's line stops promising a release that happened. ----
frame("client-locked", { who: "single", url: reviewSingle, phones: true }, async (p) => {
  await p.evaluate(({ ICON }) => {
    const card = document.querySelector('[data-testid="delivery-files"]');
    card.innerHTML = `<div class="mk-col" style="gap:10px;padding:16px"><div class="mk-row" style="gap:8px"><h2 class="mk-h2">Your files are ready once paid</h2><span class="mk-tag a">${ICON.lock}&nbsp;Locked</span></div>
      <p class="mk-sub">Northside Studio released 1 file (5.5 MB) on Dec 7. It unlocks here as soon as the studio marks your payment as received; you don't need to do anything else on this page.</p></div>
      <ol><li class="mk-row" style="gap:16px;border-top:1px solid var(--line);padding:10px 16px"><span class="mk-mono mk-sub" style="width:24px">01</span><span class="mk-col" style="flex:1;gap:2px"><span>Slow Burn</span><span class="mk-mono mk-xs">slow_burn_mix1.mp3</span></span><span class="mk-mono mk-xs">5.5 MB</span><span style="width:36px;display:flex;justify-content:center;color:var(--subtle)">${ICON.lock}</span></li></ol>`;
    const line = [...document.querySelectorAll("p")].find((x) => x.textContent.startsWith("You're hearing a lower-quality preview"));
    if (line) line.textContent = "You're hearing a lower-quality preview (192 kbps) until the studio marks your payment as received.";
    const rev = [...document.querySelectorAll("section")].find((s) => s.getAttribute("aria-label") === "Your review");
    if (rev) rev.innerHTML = `<div class="mk-row" style="gap:12px;justify-content:space-between;flex-wrap:wrap"><div class="mk-col" style="gap:2px"><h2 class="mk-h3">Your review</h2><span class="mk-sub">You approved Slow Burn, Dec 7.</span></div><span class="mk-a">Change your review</span></div>`;
  }, { ICON });
});

// ---- Client: the same link, opened again after release (the email's link lands here too). ----
frame("client-landing", { who: "album", url: P.shares.album, phones: true }, async (p) => {
  await p.evaluate(({ ICON }) => {
    const h = document.querySelector("main h1");
    h.textContent = "Your files for Paper Lanterns are ready";
    const box = h.parentElement;
    const ps = box.querySelectorAll("p"); if (ps[0]) ps[0].textContent = "Northside Studio released 7 files (30 MB) on Dec 7.";
    const btn = [...box.querySelectorAll("button")].find((b) => b.textContent.trim() === "Listen");
    if (btn) btn.innerHTML = `Open your files`;
  }, { ICON });
});

// ---- Studio: right after release, the delivery page says what happens next. ----
frame("studio-released-next", { who: "studio", url: P.album + "/delivery", phones: true }, async (p) => {
  await p.evaluate(({ ICON }) => {
    const sec = document.querySelector('section[aria-label="Delivery"]');
    const box = document.createElement("section");
    box.className = "mk-card"; box.style.padding = "20px";
    box.innerHTML = `<div class="mk-col" style="gap:12px">
      <div class="mk-row" style="gap:8px"><span class="mk-greendot"></span><h2 class="mk-h2">Released to J.M.</h2></div>
      <p class="mk-muted">The files are on J.M.'s review link now. Mixdown tells the 1 address that opted in to emails (j…@…); tell anyone else yourself.</p>
      <div class="mk-row" style="gap:8px;flex-wrap:wrap"><span class="mk-pick mk-mono" style="flex:1;min-width:220px">localhost:3000/s/mtn4o2Ce…</span><span class="mk-btn p">Copy link</span></div>
      <div class="mk-rule"></div>
      <div class="mk-row" style="justify-content:space-between"><span class="mk-h3">Downloads</span><span class="mk-xs">No downloads yet</span></div>
    </div>`;
    sec.before(box);
  }, { ICON });
});

// ---- Studio: uploading a new version of an approved track asks first, so nothing flips to "in review" and back. ----
frame("studio-upload-asks", { who: "studio", url: P.single, phones: true }, async (p) => {
  await p.evaluate(({ ICON }) => {
    const d = document.createElement("div");
    d.style.cssText = "position:fixed;inset:0;z-index:50;display:flex;align-items:center;justify-content:center;background:rgb(0 0 0 / .55);padding:16px";
    d.innerHTML = `<div class="mk-card" style="width:520px;max-width:100%;padding:20px;background:var(--surface-raised)"><div class="mk-col" style="gap:14px">
      <h2 class="mk-h2">Upload v2 of Slow Burn</h2>
      <p class="mk-muted">M.R. approved v1, and it's in the delivery. What is <span class="mk-mono">slow_burn_master.wav</span>?</p>
      <div class="mk-radio on"><span class="mk-dot"></span><span class="mk-col" style="gap:2px"><span class="mk-h3">The file to deliver instead of v1</span><span class="mk-xs">A re-render or new tags. It stays out of review; v1 stays current and approved. Release again to send it.</span></span></div>
      <div class="mk-radio"><span class="mk-dot"></span><span class="mk-col" style="gap:2px"><span class="mk-h3">A new mix for review</span><span class="mk-xs">It becomes current and M.R. is asked to review it.</span></span></div>
      <div class="mk-row" style="gap:8px;justify-content:flex-end"><span class="mk-btn">Cancel</span><span class="mk-btn p">Upload v2</span></div></div></div>`;
    document.body.append(d);
  }, { ICON });
});

// ---- Studio: after Withdraw, the page says it happened instead of silently becoming a blank release form. ----
frame("studio-withdrawn", { who: "studio", url: P.album + "/delivery?again", phones: false }, async (p) => {
  await p.evaluate(() => {
    const h = document.querySelector("main h1"); h.textContent = "Release files";
    const box = document.createElement("p");
    box.className = "mk-note"; box.style.marginTop = "6px";
    box.innerHTML = "Withdrawn Dec 7, 22:14 by R.G. J.M. can't download the files any more; 3 downloads happened before that. Release again below when you're ready.";
    h.parentElement.append(box);
    const r = [...document.querySelectorAll("p")].find((x) => x.textContent.includes("Release again") && x !== box);
  });
});

// ---- Studio: the project header says the delivery state once. ----
frame("studio-header-once", { who: "studio", url: P.single, phones: true }, async (p) => {
  await p.evaluate(() => {
    [...document.querySelectorAll("main span, main p")].filter((s) => /^Delivered/.test(s.textContent.replace(/\s+/g, " ").trim()) && !s.closest("a, button") && s.getBoundingClientRect().height < 30).forEach((s) => s.classList.add("mk-hidden"));
    const note = [...document.querySelectorAll("section, div")].find((s) => s.textContent.startsWith("Note from the latest review") && s.textContent.includes("No note"));
    if (note) note.classList.add("mk-hidden");
  });
});

for (const f of frames) {
  if (only && !f.name.includes(only)) continue;
  const variants = [[false, "dark"], [false, "light"], ...(f.phones ? [[true, "dark"], [true, "light"]] : [])];
  for (const [phone, theme] of variants) {
    const { ctx, p } = await open({ who: f.who, url: f.url, phone, theme });
    await f.fn(p);
    await p.waitForTimeout(300);
    await p.screenshot({ path: `${dir}/${f.name}-${phone ? "phone" : "desktop"}-${theme}.png`, fullPage: !f.name.includes("upload-asks") });
    await ctx.close();
  }
  console.log("frame", f.name);
}
await browser.close();
