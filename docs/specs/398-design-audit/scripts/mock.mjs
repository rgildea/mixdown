// Design audit #398: how the screenshots and mockups were made. Not app code, not a test: run by hand.
// 1. Audio: five ~4-minute MP3s made with ffmpeg's aevalsrc (noise and a low sine under a slow envelope), in
//    /tmp/claude-0/audit/audio/ (low-tide, lanterns, glasshouse, northbound, slow-burn .mp3).
// 2. Seed: copy audit-seed.spec.ts into apps/web/e2e/, run it alone (`npx playwright test e2e/audit-seed.spec.ts
//    --project chromium --workers 1`) against `npm run dev`, then delete the copy. It writes session states and paths
//    to /tmp/claude-0/audit/. Never leave the copy in e2e/: it's slow (15 min timeout) and isn't a test.
//    Then `node more-comments.mjs` adds J.M.'s four comments on Low Tide v3.
// 3. `node shots.mjs <out-dir> 1` takes the before screenshots; `node mock.mjs <out-dir>` the mockups: the real pages,
//    rearranged in the browser with a few injected styles that use the design system's tokens (no app code changes).
// Paths are absolute to the cloud session that made them; change them to run elsewhere.
import { chromium, devices } from "/home/user/mixdown/node_modules/playwright/index.mjs";
import { readFileSync, mkdirSync } from "node:fs";
const B = "http://localhost:3000";
const P = JSON.parse(readFileSync("/tmp/claude-0/audit/paths.json"));
const out = process.argv[2];
const only = process.argv[3];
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

const browser = await chromium.launch();
const jobs = [
  ["A-project", S, P.album, async (p) => projectSurgery(p, { share: "A", rows: "A", comments: "A" })],
  ["B-project", S, P.album, async (p) => projectSurgery(p, { share: "B", rows: "B", comments: "B" })],
  ["A-menu", S, P.album, async (p) => { await projectSurgery(p, { share: "A", rows: "A", comments: "A" }); await openProjectMenu(p); }, false],
  ["A-share", S, P.album, async (p) => { await projectSurgery(p, { share: "A", rows: "A", comments: "A" }); await openShare(p, "A"); }, false],
  ["B-settings", S, P.album, async (p) => { await projectSurgery(p, { share: "B", rows: "B", comments: "B" }); await openShare(p, "B"); }, false],
  ["A-single", S, P.single, async (p) => projectSurgery(p, { share: "A", rows: "A", comments: "A" })],
  ["client-review-A", C, `/review/${albumId}`, async (p) => reviewSurgery(p, true)],
  ["client-review-B", C, `/review/${albumId}`, async (p) => reviewSurgery(p, false)],
];
for (const theme of ["dark", "light"]) for (const dev of ["desktop", "phone"]) {
  for (const [name, state, url, act, full = true] of jobs) {
    if (only && !name.startsWith(only)) continue;
    const opts = dev === "phone" ? { ...devices["iPhone 13"], deviceScaleFactor: 2 } : { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 };
    const ctx = await browser.newContext({ ...opts, colorScheme: theme, storageState: state });
    const p = await ctx.newPage();
    try {
      await p.goto(B + url, { waitUntil: "networkidle" });
      await p.addStyleTag({ content: CSS });
      await p.waitForTimeout(1200);
      await act(p);
      await p.waitForTimeout(500);
      await p.screenshot({ path: `${out}/${name}-${dev}-${theme}.${dev === "phone" ? "jpg" : "png"}`, fullPage: full, ...(dev === "phone" ? { type: "jpeg", quality: 80 } : {}) });
      console.log("ok", name, dev, theme);
    } catch (e) { console.log("FAIL", name, dev, theme, String(e).slice(0, 300)); }
    await ctx.close();
  }
}
await browser.close();
