// #242 theme switch and #466 single title / record note mockups. See common.mjs for setup.
// `node theme-single-record.mjs <out-dir>`.
//   #242 A "Header switch": a theme button in every page's header (studio and client), a menu: Dark, Light, System.
//   #242 B "Profile and footer": engineers pick in Profile (Appearance); clients in the review page's footer.
//   #466 single: the status joins the project's meta line and the repeated title row goes (one treatment, as the issue says).
//   #466 record A: the note once, on the first track; the other tracks' rows point to it.
//   #466 record B: a Reviews block above the tracks with each review's note once; the track rows keep the verdicts.
import { chromium, open, out, P, S, C, C2, albumId, singleId, studioPage, clientPage } from "./common.mjs";
const dir = out(process.argv[2]);
const only = process.argv[3];
const MONO = "var(--font-jetbrains-mono),monospace";
const CSS = `
.mk-tbtn{display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;border-radius:6px;color:var(--muted);box-shadow:inset 0 0 0 1px var(--line-strong);background:var(--surface)}
.mk-tbtn.open{box-shadow:inset 0 0 0 1px var(--line-active);color:var(--foreground)}
.mk-tmenu{position:absolute;right:0;top:40px;z-index:50;width:220px;padding:4px;border-radius:6px;background:var(--surface-raised);box-shadow:inset 0 0 0 1px var(--line-strong),var(--shadow-popover);display:flex;flex-direction:column;text-align:left}
.mk-tmenu .h{padding:6px 10px 4px;font-size:12px;color:var(--subtle)}
.mk-tmenu .item{display:flex;align-items:center;gap:8px;padding:7px 10px;font-size:13px;line-height:18px;border-radius:4px;color:var(--foreground)}
.mk-tmenu .item.hl{background:var(--accent-surface);box-shadow:inset 0 0 0 1px var(--accent-line)}
.mk-tmenu .item .ck{width:14px;color:var(--accent-text)}
.mk-tmenu .item small{margin-left:auto;color:var(--subtle);font-size:12px}
.mk-seg{display:inline-flex;padding:2px;border-radius:6px;box-shadow:inset 0 0 0 1px var(--line-strong);background:var(--surface-sunken);gap:2px}
.mk-seg span{padding:4px 10px;font-size:13px;line-height:18px;border-radius:4px;color:var(--muted)}
.mk-seg span.on{background:var(--surface-raised);color:var(--foreground);box-shadow:inset 0 0 0 1px var(--line-active)}
.mk-seg.sm span{padding:2px 8px;font-size:12px;line-height:16px}
.mk-card{display:flex;flex-direction:column;gap:12px;border:1px solid var(--line);background:var(--surface);border-radius:10px;padding:16px;max-width:448px}
.mk-card h2{font-size:18px;line-height:26px;font-weight:600;margin:0}
.mk-card p{margin:0;font-size:13px;line-height:18px;color:var(--subtle)}
.mk-same{display:block;color:var(--subtle);font-size:13px}
.mk-same a{color:var(--muted);text-decoration:underline;text-decoration-color:var(--line-active);text-underline-offset:4px}
.mk-reviews{overflow:hidden;border:1px solid var(--line);background:var(--surface);border-radius:10px}
.mk-reviews > header{padding:12px 16px;border-bottom:1px solid var(--line);display:flex;justify-content:space-between;align-items:baseline;gap:12px}
.mk-reviews > header h2{font-weight:600;margin:0}
.mk-rv{padding:12px 16px;display:grid;gap:6px}
.mk-rv .top{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline;font-size:13px;color:var(--subtle)}
.mk-rv .top time{font-family:${MONO};color:var(--subtle)}
.mk-rv q{display:block;border-left:2px solid var(--line-strong);padding-left:10px;font-size:15px;line-height:22px;color:var(--foreground);quotes:none}
.mk-rv .v{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:13px}
.mk-rv .v span b{font-weight:500;color:var(--foreground)}
`;
const SUN = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><path d="M8 2.5a5.5 5.5 0 0 1 0 11z" fill="currentColor"/></svg>`;
const style = (p) => p.addStyleTag({ content: CSS });

const headerSwitch = (p, { menu, theme }) => p.evaluate(({ menu, theme, SUN }) => {
  const h = document.querySelector("header");
  const w = document.createElement("span"); w.style.position = "relative"; w.style.display = "inline-flex";
  w.innerHTML = `<span class="mk-tbtn ${menu ? "open" : ""}" aria-label="Theme">${SUN}</span>`;
  const nav = h.querySelector("nav");
  // Beside the wordmark's row end: on a phone the account links wrap under it, the switch stays top right.
  w.style.marginLeft = "auto";
  if (nav) nav.before(w);
  else { h.style.display = "flex"; h.style.justifyContent = "space-between"; h.style.alignItems = "center"; h.append(w); }
  if (menu) {
    const m = document.createElement("div"); m.className = "mk-tmenu";
    const on = theme === "dark" ? "Dark" : "Light";
    m.innerHTML = `<div class="h">Theme</div>` + ["Dark", "Light", "System"].map((t) =>
      `<div class="item ${t === on ? "hl" : ""}"><span class="ck">${t === on ? "✓" : ""}</span>${t}${t === "System" ? "<small>Follows your device</small>" : ""}</div>`).join("");
    w.append(m);
  }
}, { menu, theme, SUN });

const profileAppearance = (p, theme) => p.evaluate((theme) => {
  const main = document.querySelector("main");
  const first = main.querySelector('section[aria-label="Name"]');
  const c = document.createElement("section"); c.className = "mk-card"; c.setAttribute("aria-label", "Appearance");
  const on = theme === "dark" ? "Dark" : "Light";
  c.innerHTML = `<h2>Appearance</h2><div class="mk-seg" role="radiogroup">${["Dark", "Light", "System"].map((t) => `<span class="${t === on ? "on" : ""}">${t}</span>`).join("")}</div><p>System follows your device. Saved on this browser.</p>`;
  first.parentElement.insertBefore(c, first);
}, theme);

const clientFooter = (p, theme) => p.evaluate((theme) => {
  const f = document.querySelector("footer");
  const on = theme === "dark" ? "Dark" : "Light";
  const s = document.createElement("span"); s.style.display = "inline-flex"; s.style.alignItems = "center"; s.style.gap = "8px";
  s.innerHTML = `Theme <span class="mk-seg sm">${["Dark", "Light", "System"].map((t) => `<span class="${t === on ? "on" : ""}">${t}</span>`).join("")}</span>`;
  f.style.alignItems = "center";
  f.firstElementChild.after(s);
}, theme);

const singleFix = (p) => p.evaluate(() => {
  const main = document.querySelector("main");
  const meta = main.querySelector("h1").nextElementSibling;
  const status = main.querySelector('[data-testid="track-status"]');
  const row = status.closest("div.flex.flex-wrap");
  const s = document.createElement("span"); s.style.marginLeft = "8px"; s.style.verticalAlign = "1px";
  s.append(...status.childNodes);
  meta.append(s);
  row.remove();
});

const recordFix = (p, v) => p.evaluate((v) => {
  const secs = [...document.querySelectorAll("main section[aria-label]")].filter((s) => s.querySelector("ol"));
  const entries = secs.flatMap((s) => [...s.querySelectorAll('li[data-testid="record-entry"]')].map((li) => ({ s, li })));
  const note = (li) => li.querySelector("span.block.whitespace-pre-wrap");
  if (v === "A") {
    let first = null;
    for (const { s, li } of entries) {
      const n = note(li); if (!n) continue;
      if (!first) { first = s; continue; }
      const t = first.querySelector("h2").textContent.replace(/^(\d\d)/, "$1 ");
      const r = document.createElement("span"); r.className = "mk-same";
      r.innerHTML = `Same review as <a>${t}</a>, with its note`;
      n.replaceWith(r);
    }
  } else {
    let n0 = null, who = "", when = "";
    const verdicts = [];
    for (const { s, li } of entries) {
      const n = note(li); if (!n) continue;
      n0 ??= n.textContent;
      who = li.children[2].querySelector("span").textContent;
      when = li.querySelector("time").textContent;
      const t = s.querySelector("h2").textContent.replace(/^\d\d/, "");
      verdicts.push([t, li.children[1].firstElementChild.textContent]);
      n.remove();
    }
    const box = document.createElement("section"); box.className = "mk-reviews"; box.setAttribute("aria-label", "Reviews");
    const ap = verdicts.filter((x) => x[1] === "Approved").length;
    box.innerHTML = `<header><h2>Reviews</h2><span class="mk-note">1 review · newest first</span></header>
      <div class="mk-rv"><div class="top"><time>${when}</time><span><b style="color:var(--foreground);font-weight:500">${who}</b> <span style="font-size:12px;color:var(--faint)">guest</span></span><span>${verdicts.length} tracks: ${ap} approved, ${verdicts.length - ap} changes requested</span></div>
      <q>${n0}</q></div>`;
    secs[0].before(box);
  }
}, v);

const browser = await chromium.launch();
const shot = async (name, o, fn, crop) => {
  if (only && !name.startsWith(only)) return;
  const { ctx, p } = await open(browser, o);
  try {
    await style(p);
    await fn(p);
    await p.waitForTimeout(300);
    if (crop === "bottom") {
      const h = await p.evaluate(() => document.documentElement.scrollHeight);
      const vw = await p.evaluate(() => innerWidth);
      await p.screenshot({ path: `${dir}/${name}.png`, fullPage: true, clip: { x: 0, y: Math.max(0, h - 360), width: vw, height: 360 } });
    } else if (crop === "full") await p.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
    else if (typeof crop === "number") { const vw = await p.evaluate(() => innerWidth); await p.screenshot({ path: `${dir}/${name}.png`, clip: { x: 0, y: 0, width: vw, height: crop } }); }
    else await p.screenshot({ path: `${dir}/${name}.png` });
    console.log("ok", name);
  } catch (e) { console.log("FAIL", name, String(e).slice(0, 300)); }
  await ctx.close();
};
for (const theme of ["dark", "light"]) {
  for (const phone of [false, true]) {
    const dev = phone ? "phone" : "desktop", top = phone ? 520 : 420;
    // #242
    await shot(`theme-A-studio-${dev}-${theme}`, { state: S, url: P.album, phone, theme }, async (p) => { await studioPage(p); await headerSwitch(p, { menu: true, theme }); }, top);
    await shot(`theme-A-client-${dev}-${theme}`, { state: C, url: `/review/${albumId}`, phone, theme }, async (p) => { await clientPage(p); await headerSwitch(p, { menu: true, theme }); }, top);
    await shot(`theme-B-studio-${dev}-${theme}`, { state: S, url: "/profile", phone, theme }, (p) => profileAppearance(p, theme), phone ? 700 : 560);
    await shot(`theme-B-client-${dev}-${theme}`, { state: C, url: `/review/${albumId}`, phone, theme }, async (p) => { await clientPage(p); await clientFooter(p, theme); }, "bottom");
    // #466 single
    await shot(`single-today-${dev}-${theme}`, { state: S, url: P.single, phone, theme }, (p) => studioPage(p), phone ? 640 : 520);
    await shot(`single-after-${dev}-${theme}`, { state: S, url: P.single, phone, theme }, async (p) => { await studioPage(p); await singleFix(p); }, phone ? 640 : 520);
    // #466 record
    for (const v of ["today", "A", "B"]) await shot(`record-${v}-${dev}-${theme}`, { state: S, url: `${P.album}/record`, phone, theme, h: 1200 }, (p) => v === "today" ? null : recordFix(p, v), "full");
  }
}
await browser.close();
