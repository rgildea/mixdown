// #226 + #405 player card mockups (with room for #190 stats and #191 meter). See common.mjs for setup.
// `node player.mjs <out-dir>`: Today, A and B for each view, both themes.
//   A "Readout strip": one card, one column; the live meter and the version's stats in a sunken strip under the transport.
//   B "Meter bridge": a vertical L/R meter beside the waveform; the version's stats behind a Stats button (a Popover).
// Both fix #405 the same way: the version's name once (in the picker, or as the head's label with one version), Download
// on the head row, and one details line under it; the file name only when it differs from the version's name.
import { chromium, open, out, P, S, C, albumId, studioPage, clientPage, twoPanes, seek } from "./common.mjs";
const dir = out(process.argv[2]);
const only = process.argv[3];

const CSS = `
.mk-head{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:36px}
.mk-head > .mk-l{min-width:0;display:flex;align-items:center;gap:12px}
.mk-head > .mk-r{display:flex;align-items:center;gap:8px;flex-shrink:0}
.mk-vlabel{display:flex;align-items:baseline;gap:8px;min-width:0;font-size:15px}
.mk-vlabel b{font-family:var(--font-jetbrains-mono),monospace;color:var(--accent-text);font-weight:500;font-size:13px}
.mk-vlabel span{font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mk-details{display:flex;align-items:center;gap:8px;font-size:13px;line-height:18px;color:var(--subtle);min-width:0;margin-top:-4px;flex-wrap:wrap}
.mk-file{font-family:var(--font-jetbrains-mono),monospace;font-size:12px;color:var(--subtle);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.mk-iconsq{display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;border-radius:6px;background:var(--surface);box-shadow:inset 0 0 0 1px var(--line-strong);color:var(--foreground)}
.mk-strip{border:1px solid var(--line);background:var(--surface-sunken);border-radius:6px;padding:10px 12px;display:grid;gap:10px}
.mk-row{display:flex;align-items:center;gap:12px;flex-wrap:wrap;row-gap:6px}
.mk-lbl{font-size:12px;line-height:16px;color:var(--subtle);width:72px;flex-shrink:0}
.mk-stats{display:flex;flex-wrap:wrap;gap:4px 16px;flex:1;min-width:0}
.mk-stat{display:inline-flex;align-items:baseline;gap:5px;font-size:12px;line-height:16px;color:var(--subtle);white-space:nowrap}
.mk-stat b{font-family:var(--font-jetbrains-mono),monospace;font-size:13px;font-weight:500;color:var(--foreground)}
.mk-stat.warn b{color:var(--danger)}
.mk-hm{flex:1;display:grid;gap:3px;min-width:140px}
.mk-hm .ch{display:flex;align-items:center;gap:6px}
.mk-hm .ch i{font-style:normal;font-family:var(--font-jetbrains-mono),monospace;font-size:10px;line-height:10px;color:var(--subtle);width:8px}
.mk-hm .bar{position:relative;flex:1;height:6px;background:var(--line);border-radius:2px;overflow:hidden}
.mk-hm .bar b{position:absolute;left:0;top:0;bottom:0;background:var(--waveform-played)}
.mk-hm .bar em{position:absolute;top:0;bottom:0;width:2px;background:var(--foreground)}
.mk-hm .sc{display:flex;justify-content:space-between;margin-left:14px;font-family:var(--font-jetbrains-mono),monospace;font-size:10px;line-height:12px;color:var(--faint)}
.mk-live{display:flex;gap:4px 14px;flex-wrap:wrap}
@media (max-width:639px){.mk-strip .mk-row{flex-direction:column;align-items:stretch!important;gap:6px}.mk-strip .mk-lbl{width:auto}.mk-live{gap:4px 10px}}
.mk-wrap{display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:12px}
.mk-rack{display:flex;gap:10px;align-items:flex-end;padding-top:20px}
.mk-vm{display:flex;gap:8px;height:96px;align-items:stretch}
.mk-vm .scale{display:flex;flex-direction:column;justify-content:space-between;font-family:var(--font-jetbrains-mono),monospace;font-size:10px;line-height:10px;color:var(--faint);text-align:right}
.mk-vm .col{display:flex;flex-direction:column;align-items:center;gap:4px}
.mk-vm .col i{font-style:normal;font-family:var(--font-jetbrains-mono),monospace;font-size:10px;line-height:10px;color:var(--subtle)}
.mk-vm .bar{position:relative;width:8px;flex:1;background:var(--line);border-radius:2px;overflow:hidden}
.mk-vm .bar b{position:absolute;left:0;right:0;bottom:0;background:var(--waveform-played)}
.mk-vm .bar em{position:absolute;left:0;right:0;height:2px;background:var(--foreground)}
.mk-vread{display:grid;gap:6px;height:96px;align-content:space-between}
.mk-vread .mk-stat{flex-direction:column;gap:0;align-items:flex-start}
.mk-statsbtn{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 8px;border-radius:6px;background:var(--surface);box-shadow:inset 0 0 0 1px var(--line-strong);color:var(--foreground);font-size:12px;font-weight:500}
.mk-statsbtn.open{box-shadow:inset 0 0 0 1px var(--line-active)}
.mk-pop{position:absolute;z-index:50;width:300px;padding:12px;border-radius:6px;background:var(--surface-raised);box-shadow:inset 0 0 0 1px var(--line-strong),var(--shadow-popover);display:grid;gap:8px}
.mk-pop h3{font-size:13px;font-weight:600;margin:0}
.mk-pop table{border-collapse:collapse;font-size:12px;color:var(--subtle)}
.mk-pop td{padding:3px 0;border-top:1px solid var(--line)}
.mk-pop td.v{text-align:right;font-family:var(--font-jetbrains-mono),monospace;font-size:13px;color:var(--foreground);padding-left:12px;white-space:nowrap}
.mk-pop p{margin:0;font-size:12px;line-height:16px;color:var(--subtle)}
`;

// Made-up numbers for what #190 and #191 would show; LUFS-I and sample peak are the version's real ones.
const DOWNLOAD_ICON = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.5v8M4.5 7 8 10.5 11.5 7M3 13.5h10"/></svg>`;

const surgery = (p, opts) => p.evaluate(({ v, studio, rename, popover, CSS, DOWNLOAD_ICON }) => {
  if (v === "today") return;
  const st = document.createElement("style"); st.textContent = CSS; document.head.append(st);
  const narrow = innerWidth < 640;
  const mix = document.querySelector('section[aria-label="Mix"]');
  const kids = [...mix.children];
  const details = kids.find((k) => k.classList.contains("min-h-control"));
  const pickerRow = kids.indexOf(details) > 0 && kids[0].tagName === "DIV" && kids[0] !== details && !kids[0].dataset.testid ? kids[0] : null;
  const picker = pickerRow?.querySelector('button[aria-haspopup="listbox"]')?.closest("div.min-w-0");
  const actions = pickerRow ? [...pickerRow.children].filter((c) => c !== picker) : [];
  const stats = mix.querySelector('[data-testid="loudness-stats"]');
  const nameEl = details.querySelector("p span.font-medium");
  let name = nameEl?.textContent ?? "";
  let file = details.querySelector("p span.font-mono")?.textContent ?? "";
  if (rename) { name = rename.name; file = rename.file; }
  const metaP = details.querySelector("p.text-sm.text-subtle");
  const [vtag, len, size] = metaP.textContent.split(" · ");
  const tag = metaP.nextElementSibling;
  const dl = mix.querySelector('[data-testid="download"]');
  mix.querySelector('[data-testid="download-phone"]')?.classList.add("mk-hidden");

  // Head row: the version (picker, or a label with one version), then a single's actions and Download.
  const head = document.createElement("div"); head.className = "mk-head";
  const l = document.createElement("div"); l.className = "mk-l";
  const r = document.createElement("div"); r.className = "mk-r";
  if (picker) { l.append(picker); picker.style.flex = narrow ? "1" : ""; l.style.flex = "1"; }
  else l.innerHTML = `<span class="mk-vlabel"><b>${vtag}</b><span>${name}</span></span>`;
  if (narrow && dl) { const sq = document.createElement("span"); sq.className = "mk-iconsq"; sq.setAttribute("aria-label", "Download"); sq.innerHTML = DOWNLOAD_ICON; r.append(sq); dl.classList.add("mk-hidden"); }
  else if (dl) { dl.classList.remove("max-sm:hidden"); r.append(dl); }
  actions.forEach((a) => r.append(a));
  head.append(l, r);
  // Details: the file (studio, when it isn't the version's name already), length, size, the what's-playing tag.
  const d = document.createElement("div"); d.className = "mk-details";
  const stem = file.replace(/\.[^.]+$/, "");
  const parts = [];
  if (studio && file && stem !== name) parts.push(`<span class="mk-file" title="${file}">${narrow && file.length > 34 ? file.slice(0, 18) + "…" + file.slice(-15) : file}</span>`);
  parts.push(len);
  if (!narrow || !parts.length || parts.length < 2) parts.push(size);
  d.innerHTML = parts.join(" · ").replaceAll("· ", "<span>·</span> ").replace(/(\d:\d\d)/, "<span>$1</span>");
  if (tag) d.append(tag);
  pickerRow?.remove();
  details.replaceWith(head);
  head.after(d);
  stats?.classList.add("mk-hidden");
  if (!studio) return;

  // The version's numbers (#190) and the meter (#191). Real LUFS-I and sample peak; the rest made up for the mockup.
  const m = (stats?.textContent ?? "").match(/([−-][\d.]+) LUFS · ([−-][\d.]+) dBFS/);
  const lufs = m ? parseFloat(m[1].replace("−", "-")) : -14.5, sp = m ? parseFloat(m[2].replace("−", "-")) : -1.1;
  const tp = sp + 0.4, f = (x) => (x < 0 ? "−" : "") + Math.abs(x).toFixed(1);
  const S = [["LUFS-I", f(lufs)], ["True peak", f(tp) + " dBTP"], ["Sample peak", f(sp) + " dBFS"], ["LRA", "5.2 LU"], ["PLR", (tp - lufs).toFixed(1)], ["PSR", "7.8"], ["DR", "9"]];
  const stat = ([k, val]) => `<span class="mk-stat">${k} <b>${val}</b></span>`;
  const live = narrow ? [["Peak", "−7.9 dBTP"], ["Short-term", "−12.4"], ["Momentary", "−11.8"]] : [["Peak", "−7.9 dBTP"], ["Short-term", "−12.4 LUFS"], ["Momentary", "−11.8 LUFS"]];
  const hm = `<div class="mk-hm" aria-label="Level meter"><div class="ch"><i>L</i><span class="bar"><b style="width:71%"></b><em style="left:79%"></em></span></div><div class="ch"><i>R</i><span class="bar"><b style="width:67%"></b><em style="left:77%"></em></span></div><div class="sc"><span>−48</span><span>−24</span><span>−12</span><span>−6</span><span>−3</span><span>0</span></div></div>`;
  const wp = mix.querySelector('[data-testid="transport"]').parentElement;
  const wave = wp.firstElementChild;

  if (v === "A") {
    const strip = document.createElement("div"); strip.className = "mk-strip";
    strip.innerHTML = narrow
      ? `<div class="mk-row"><span class="mk-lbl">At playhead</span>${hm}<div class="mk-live">${live.map(stat).join("")}</div></div>
         <div class="mk-row" style="align-items:flex-start"><span class="mk-lbl">This version</span><div class="mk-stats">${S.map(stat).join("")}</div></div>`
      : `<div class="mk-row"><span class="mk-lbl">At playhead</span>${hm}<div class="mk-live">${live.map(stat).join("")}</div></div>
         <div class="mk-row" style="align-items:flex-start"><span class="mk-lbl">This version</span><div class="mk-stats">${S.map(stat).join("")}</div></div>`;
    wp.querySelector('[data-testid="transport"]').after(strip);
  } else {
    // B: the meter bridge beside the well (desktop), a thin meter under it on a phone; stats behind a button.
    if (narrow) {
      const row = document.createElement("div"); row.className = "mk-row"; row.style.gap = "10px";
      row.innerHTML = `${hm}`;
      row.querySelector(".mk-hm").style.minWidth = "0";
      wave.after(row);
      const ro = document.createElement("div"); ro.className = "mk-live"; ro.style.marginTop = "-6px"; ro.innerHTML = live.map(stat).join("");
      row.after(ro);
    } else {
      const g = document.createElement("div"); g.className = "mk-wrap";
      wave.before(g); g.append(wave);
      const rack = document.createElement("div"); rack.className = "mk-rack"; rack.setAttribute("aria-label", "Level meter");
      const lvl = [["0", 0], ["−6", 0], ["−12", 0], ["−24", 0], ["−48", 0]];
      rack.innerHTML = `<div class="mk-vm"><div class="scale">${lvl.map(([t]) => `<span>${t}</span>`).join("")}</div>
        <div class="col"><span class="bar"><b style="height:71%"></b><em style="bottom:79%"></em></span><i>L</i></div>
        <div class="col"><span class="bar"><b style="height:67%"></b><em style="bottom:77%"></em></span><i>R</i></div></div>
        <div class="mk-vread">${live.map(([k, val]) => `<span class="mk-stat">${k}<b>${val}</b></span>`).join("")}</div>`;
      g.append(rack);
    }
    const btn = document.createElement("span"); btn.className = "mk-statsbtn" + (popover ? " open" : ""); btn.textContent = "Stats";
    btn.style.position = "relative";
    d.append(btn);
    if (popover) {
      const pop = document.createElement("div"); pop.className = "mk-pop";
      pop.innerHTML = `<h3>This version</h3><table>${S.map(([k, val]) => `<tr><td>${k}</td><td class="v">${val}</td></tr>`).join("")}</table><p>Measured at upload, from the file you uploaded.</p>`;
      document.body.append(pop);
      const r0 = btn.getBoundingClientRect();
      pop.style.top = r0.bottom + scrollY + 6 + "px";
      pop.style.left = Math.max(16, Math.min(r0.left, innerWidth - 316)) + "px";
    }
  }
}, { ...opts, CSS, DOWNLOAD_ICON });

const views = [
  // name, state, url, phone, studio, extra
  ["studio-album", S, P.album, false, true],
  ["studio-album-phone", S, P.album, true, true],
  ["studio-one-phone", S, `${P.album}?track=GLASS`, true, true, { rename: { name: "Final, vocal up", file: "glasshouse_mix1_final_vocal_up_master.mp3" } }],
  ["studio-one", S, `${P.album}?track=GLASS`, false, true, { rename: { name: "Final, vocal up", file: "glasshouse_mix1_final_vocal_up_master.mp3" } }],
  ["client-album", C, `/review/${albumId}`, false, false],
  ["client-album-phone", C, `/review/${albumId}`, true, false],
];
const browser = await chromium.launch();
// Glasshouse's track id, from the studio's sheet.
{
  const { ctx, p } = await open(browser, { state: S, url: P.album, theme: "dark", dsf: 1 });
  const href = await p.getByRole("link", { name: "Glasshouse", exact: true }).first().getAttribute("href");
  for (const v of views) v[2] = v[2].replace("?track=GLASS", href.slice(href.indexOf("?")));
  await ctx.close();
}
for (const theme of ["dark", "light"]) for (const [name, state, url, phone, studio, extra = {}] of views) {
  if (only && !only.split(",").includes(name)) continue;
  for (const v of studio ? ["today", "A", "B", ...(phone ? [] : ["B-stats"])] : ["today", "A"]) {
    const { ctx, p } = await open(browser, { state, url, phone, theme, h: 820 });
    try {
      if (studio) await studioPage(p); else await clientPage(p);
      await twoPanes(p);
      await seek(p, 0.38);
      await surgery(p, { v: v.replace("-stats", ""), studio, rename: v === "today" ? null : extra.rename, popover: v === "B-stats" });
      await p.waitForTimeout(300);
      const card = p.locator('section[aria-label="Mix"]');
      if (phone) {
        const bb = await card.boundingBox();
        await p.screenshot({ path: `${dir}/${name}-${v}-${theme}.png`, fullPage: true, clip: { x: 0, y: Math.max(0, bb.y - 64), width: bb.x * 2 + bb.width, height: bb.height + 80 } });
      } else {
        // The card only (the page around it is the same in every variant); the full window is in <name>-page-*.png.
        const bb = await card.boundingBox();
        await p.screenshot({ path: `${dir}/${name}-${v}-${theme}.png`, fullPage: true, clip: { x: bb.x - 16, y: bb.y - 56, width: bb.width + 32, height: bb.height + 72 } });
        await p.screenshot({ path: `${dir}/${name}-page-${v}-${theme}.png` });
      }
      console.log("ok", name, v, theme);
    } catch (e) { console.log("FAIL", name, v, theme, String(e).slice(0, 300)); }
    await ctx.close();
  }
}
await browser.close();
