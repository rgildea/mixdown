// Spike #399: how the full-width mockups were made. Not app code, not a test: run by hand.
// Same data and setup as the design audit (docs/specs/398-design-audit/scripts/: audio, audit-seed.spec.ts,
// more-comments.mjs), then `node mock.mjs <out-dir>`. Each shot is the real page with the audit's accepted changes
// (#462 ⋯ menu, #463 Share button, #464 quieter rows, #465 client page tidy) drawn in, then the layout variant:
//   today: the 960 px column;  A: two panes in a 1280 px shell;  B: two panes, full width (no cap).
// The audit's helpers below are copied from its mock.mjs, unchanged.
import { chromium, devices } from "/home/user/mixdown/node_modules/playwright/index.mjs";
import { readFileSync, mkdirSync } from "node:fs";
const B = "http://localhost:3000";
const P = JSON.parse(readFileSync("/tmp/claude-0/audit/paths.json"));
const out = process.argv[2];
const only = process.argv[3];
const dsf = Number(process.argv[4] ?? 1);
mkdirSync(out, { recursive: true });
const albumId = P.album.split("/").pop();
const S = "/tmp/claude-0/audit/state.json", C = "/tmp/claude-0/audit/client-state.json";

// Helper styles from the design system's tokens (var(--…)), for the few elements Tailwind hasn't generated.
const CSS = `
nextjs-portal{display:none!important}
.mk-iconbtn{display:inline-flex;align-items:center;justify-content:center;height:36px;width:36px;border-radius:6px;background:var(--surface);box-shadow:inset 0 0 0 1px var(--line-strong);color:var(--foreground);font-size:18px;line-height:1;letter-spacing:1px}
.mk-iconbtn.open{box-shadow:inset 0 0 0 1px var(--line-active)}
.mk-menu{position:absolute;right:0;top:42px;z-index:50;width:212px;padding:4px;border-radius:6px;background:var(--surface-raised);box-shadow:inset 0 0 0 1px var(--line-strong),var(--shadow-popover);display:flex;flex-direction:column;text-align:left}
.mk-menu div.item{padding:7px 10px;font-size:13px;line-height:18px;border-radius:4px;color:var(--foreground);white-space:nowrap}
.mk-menu div.item.hl{background:var(--accent-surface);box-shadow:inset 0 0 0 1px var(--accent-line)}
.mk-menu div.item.danger{color:var(--danger)}
.mk-menu div.item small{display:block;white-space:normal;color:var(--subtle);font-size:12px;line-height:16px}
.mk-menu hr{border:0;border-top:1px solid var(--line);margin:4px 0}
.mk-sharebtn{display:inline-flex;align-items:center;gap:8px;height:36px;padding:0 12px;border-radius:6px;background:var(--surface);box-shadow:inset 0 0 0 1px var(--line-strong);color:var(--foreground);font-size:13px;font-weight:500}
.mk-dot{width:7px;height:7px;border-radius:9px;background:var(--success)}
.mk-strip{display:flex;align-items:center;gap:12px;flex-wrap:wrap;border:1px solid var(--line);background:var(--surface);border-radius:10px;padding:12px 16px}
.mk-strip .lbl{font-size:15px;font-weight:600}
.mk-strip .url{flex:1;min-width:160px;font-family:var(--font-mono),monospace;font-size:13px;color:var(--muted);background:var(--surface-sunken);border:1px solid var(--line-strong);border-radius:6px;height:36px;line-height:34px;padding:0 10px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.mk-link{font-size:13px;color:var(--muted);text-decoration:underline;text-decoration-color:var(--line-active);text-underline-offset:4px}
.mk-note{font-size:13px;color:var(--subtle)}
.mk-hidden{display:none!important}
.mk-scrim{position:fixed;inset:0;background:var(--scrim);z-index:60}
.mk-dialog{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:61;width:560px;max-width:calc(100% - 2rem);max-height:calc(100% - 2rem);overflow:auto;border-radius:10px;border:1px solid var(--line-strong);background:var(--surface-raised);box-shadow:var(--shadow-popover);padding:20px;display:flex;flex-direction:column;gap:12px}
.mk-dialog section{border:0!important;padding:0!important;background:transparent!important}
.mk-foot{display:flex;justify-content:flex-end;gap:8px;padding-top:4px}
@media (max-width:639px){.mk-dialog{left:0;right:0;top:auto;bottom:0;transform:none;width:100%;max-width:100%;border-radius:10px 10px 0 0}}
`;

// The project page's pieces.
const projectSurgery = async (p, v) => p.evaluate((v) => {
  const main = document.querySelector("main");
  const q = (s, r = document) => r.querySelector(s);
  const qa = (s, r = document) => [...r.querySelectorAll(s)];
  const header = main.querySelector(":scope div.flex.items-end.justify-between") ?? main.querySelector("div");
  const btnByText = (t, r = document) => qa("button, a", r).find((b) => b.textContent.trim() === t);
  // 1. Rare project actions go into a ⋯ menu: Edit details, Approval record, Record client review, Archive, Delete.
  btnByText("Edit details", header)?.classList.add("mk-hidden");
  btnByText("Approval record", header)?.classList.add("mk-hidden");
  btnByText("Record client review…", header)?.classList.add("mk-hidden");
  const actions = btnByText("Add track", header).parentElement;
  const wrap = document.createElement("span");
  wrap.style.position = "relative";
  wrap.innerHTML = `<span class="mk-iconbtn" aria-label="Project actions">⋯</span>`;
  actions.append(wrap);
  // 2. Share.
  const share = q('section[aria-label="Share with client"]');
  const url = share.querySelector('input[aria-label="Share link"]')?.value ?? "";
  if (v.share === "A") {
    const b = document.createElement("span");
    b.className = "mk-sharebtn";
    b.innerHTML = `<span class="mk-dot"></span>Share`;
    actions.prepend(b);
    share.classList.add("mk-hidden");
  } else {
    const strip = document.createElement("div");
    strip.className = "mk-strip";
    strip.innerHTML = `<span class="lbl">Client link</span>`;
    const inp = share.querySelector('input[aria-label="Share link"]').cloneNode(true);
    inp.value = url; inp.style.flex = "1"; inp.style.minWidth = "160px";
    strip.append(inp);
    const copy = btnByText("Copy link", share).cloneNode(true);
    strip.append(copy);
    const set = document.createElement("span");
    set.className = "mk-link";
    set.textContent = "Link settings…";
    strip.append(set);
    share.before(strip); share.classList.add("mk-hidden");
  }
  q('section[aria-label="Archive this project"]')?.classList.add("mk-hidden");
  q('section[aria-label="Delete this project"]')?.classList.add("mk-hidden");
  // 3. Quieter track rows: no rename pencils; Upload only on the selected row (A) or only in ⋯ (B).
  const table = q('table[aria-label="Tracks"]');
  if (table) {
    qa('button[aria-label^="Rename"]', table).forEach((b) => b.classList.add("mk-hidden"));
    qa("tbody tr", table).forEach((tr) => {
      const up = qa("button", tr).find((b) => /^Upload/.test(b.getAttribute("aria-label") ?? ""));
      if (!up) return;
      if (v.rows === "B" || tr.getAttribute("aria-current") !== "true") up.style.visibility = "hidden";
    });
  }
  // 4. Comments next to the composer (A): the Comments card moves up under the player.
  if (v.comments === "A") {
    const mix = q('section[aria-label="Mix"]');
    const comments = q('section[aria-label="Comments"]');
    if (mix && comments) mix.after(comments);
  }
}, v);

const openProjectMenu = (p) => p.evaluate(() => {
  const w = document.querySelector('[aria-label="Project actions"]');
  w.classList.add("open");
  const m = document.createElement("div");
  m.className = "mk-menu";
  m.innerHTML = `<div class="item hl">Edit details…</div><div class="item">Approval record</div><div class="item">Record client review…<small>A review the client sent by email or call</small></div><hr><div class="item">Archive project…</div><div class="item danger">Delete project…</div>`;
  w.parentElement.append(m);
});

// The share dialog (A) or link settings (B): the share card's own parts, in a dialog.
const openShare = (p, v) => p.evaluate((v) => {
  const share = document.querySelector('section[aria-label="Share with client"]');
  const d = document.createElement("div");
  d.className = "mk-dialog";
  const kids = [...share.children].map((c) => c.cloneNode(true));
  if (v === "B") {
    // Link settings: everything but the link and Copy (already on the strip).
    kids[0].querySelector("h2").textContent = "Link settings";
    kids.splice(1, 2);
  }
  kids.forEach((k) => d.append(k));
  d.querySelectorAll("h2").forEach((h) => (h.className = "text-heading font-semibold"));
  const foot = document.createElement("div");
  foot.className = "mk-foot";
  foot.innerHTML = `<span class="mk-sharebtn">Done</span>`;
  d.append(foot);
  const s = document.createElement("div");
  s.className = "mk-scrim";
  document.body.append(s, d);
}, v);

const reviewSurgery = (p, moveComments) => p.evaluate((moveComments) => {
  const q = (s) => document.querySelector(s);
  const main = document.querySelector("main");
  // Comments under the player.
  if (moveComments) q('section[aria-label="Mix"]').after(q('section[aria-label="Comments"]'));
  // The approval record link joins the header's meta line.
  const rec = [...main.querySelectorAll(":scope > p")].find((x) => x.textContent.includes("Approval record"));
  const meta = main.querySelector("h1").nextElementSibling;
  if (rec && meta) {
    const a = rec.querySelector("a");
    meta.append(" · ");
    meta.append(a);
    a.className = "mk-link";
    rec.remove();
  }
  // New-version emails become one line under Your review.
  const em = q('section[aria-label="New-version emails"]');
  const line = document.createElement("p");
  line.className = "mk-note";
  line.innerHTML = `Want to hear when there's a new version? <span class="mk-link">Email me</span>`;
  em.replaceWith(line);
}, moveComments);


// The layout variant. Two panes from 1280 px (Tailwind's xl): the header stays full width; the player and what follows
// it on the left; the Comments card on the right (384 px), sticky, scrolling on its own.
const LAYOUT_CSS = `
.mk-shell{max-width:var(--mk-shell)!important}
.mk-panes{display:grid;grid-template-columns:minmax(0,1fr) 384px;column-gap:24px;align-items:start}
.mk-left{display:flex;flex-direction:column;gap:24px;min-width:0}
.mk-right{position:sticky;top:16px;max-height:calc(100vh - 32px);display:flex;flex-direction:column;min-height:0}
.mk-right > section{min-height:0;overflow:auto}
`;
const layout = (p, v) => p.evaluate(({ v, css }) => {
  if (v === "today") return { applied: false };
  const shell = document.querySelector("main").closest("div.max-w-shell") ?? document.querySelector("div.max-w-shell");
  const st = document.createElement("style"); st.textContent = css; document.head.append(st);
  shell.classList.add("mk-shell");
  shell.style.setProperty("--mk-shell", v === "A" ? "1280px" : "none");
  if (window.innerWidth < 1280) return { applied: false };
  const mix = document.querySelector('section[aria-label="Mix"]');
  const comments = document.querySelector('section[aria-label="Comments"]');
  if (!mix || !comments) return { applied: false };
  const main = mix.parentElement;
  const grid = document.createElement("div"); grid.className = "mk-panes";
  const left = document.createElement("div"); left.className = "mk-left";
  const right = document.createElement("aside"); right.className = "mk-right";
  mix.before(grid);
  // Everything from the player down goes left, except the comments and the page footer.
  let n = grid.nextElementSibling;
  while (n) { const next = n.nextElementSibling; if (n !== comments && n.tagName !== "FOOTER" && n.tagName !== "DIALOG") left.append(n); n = next; }
  right.append(comments);
  grid.append(left, right);
  return { applied: true };
}, { v, css: LAYOUT_CSS });

// What each variant does with the width, for the doc.
const measure = (p) => p.evaluate(() => {
  const r = (s) => document.querySelector(s)?.getBoundingClientRect();
  const wave = r('[aria-label="Seek"]'), comments = r('section[aria-label="Comments"]'), sheet = r('table[aria-label="Tracks"]');
  const li = document.querySelector('section[aria-label="Comments"] li p') ?? document.querySelector('section[aria-label="Comments"] li');
  const cs = li && getComputedStyle(li);
  const chars = li ? Math.round(li.getBoundingClientRect().width / (parseFloat(cs.fontSize) * 0.5)) : null;
  return { page: document.documentElement.scrollHeight, wave: wave && Math.round(wave.width), commentsTop: comments && Math.round(comments.top),
    commentsW: comments && Math.round(comments.width), sheetTop: sheet && Math.round(sheet.top), sheetW: sheet && Math.round(sheet.width), lineChars: chars };
});

const widths = [[1280, 800], [1440, 900], [1920, 1080]];
const pages = [
  ["project", S, P.album, (p) => projectSurgery(p, { share: "A", rows: "A", comments: "B" })],
  ["client", C, `/review/${albumId}`, (p) => reviewSurgery(p, false)],
  ["projects", S, "/projects", async () => {}],
];
const browser = await chromium.launch();
const stats = [];
for (const theme of ["dark", "light"]) {
  for (const [page, state, url, surgery] of pages) {
    if (only && only !== page) continue;
    const sizes = page === "projects" ? [[1440, 900]] : widths;
    for (const [w, h] of sizes) for (const v of ["today", "A", "B"]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dsf, colorScheme: theme, storageState: state });
      const p = await ctx.newPage();
      try {
        await p.goto(B + url, { waitUntil: "networkidle" });
        await p.addStyleTag({ content: CSS });
        await p.waitForTimeout(1200);
        await surgery(p);
        await layout(p, v);
        await p.waitForTimeout(400);
        await p.screenshot({ path: `${out}/${page}-${w}-${v}-${theme}.png` });
        if (theme === "dark") stats.push({ page, w, v, ...(await measure(p)) });
        console.log("ok", page, w, v, theme);
      } catch (e) { console.log("FAIL", page, w, v, theme, String(e).slice(0, 300)); }
      await ctx.close();
    }
    // Phone: the same for every variant (the audit's order, sheet before comments), full page.
    if (page === "projects") continue;
    const ctx = await browser.newContext({ ...devices["iPhone 13"], colorScheme: theme, storageState: state });
    const p = await ctx.newPage();
    await p.goto(B + url, { waitUntil: "networkidle" });
    await p.addStyleTag({ content: CSS });
    await p.waitForTimeout(1200);
    await surgery(p);
    await p.waitForTimeout(400);
    await p.screenshot({ path: `${out}/${page}-phone-${theme}.jpg`, fullPage: true, type: "jpeg", quality: 80 });
    await ctx.close();
  }
}
await browser.close();
console.log(JSON.stringify(stats));
