// Sprint 11 mockup pass (#226 + #405, #242, #466): shared helpers. Not app code, not a test: run by hand.
// Data and setup: the design audit's (docs/specs/398-design-audit/scripts/: audio, audit-seed.spec.ts, more-comments.mjs),
// then `node player.mjs <out>`, `node theme.mjs <out>`, `node single-record.mjs <out>` and `node compare.mjs <shots> <out>`.
// Each shot is the real page (local stack, `npm run dev`) rearranged in the browser with a few injected styles that use
// the design system's tokens: no app code changes. Paths are absolute to the cloud session that made them.
import { chromium, devices } from "/home/user/mixdown/node_modules/playwright/index.mjs";
import { readFileSync, mkdirSync } from "node:fs";
export { chromium, devices };
export const B = "http://localhost:3000";
export const P = JSON.parse(readFileSync("/tmp/claude-0/audit/paths.json"));
export const albumId = P.album.split("/").pop();
export const singleId = P.single.split("/").pop();
export const S = "/tmp/claude-0/audit/state.json", C = "/tmp/claude-0/audit/client-state.json", C2 = "/tmp/claude-0/audit/client2-state.json";
export const out = (d) => (mkdirSync(d, { recursive: true }), d);
export const PHONE = devices["iPhone 13"];

// Pages as #462-#465 and #471 (A) will leave them, so the mockups show the page the build lands on. From #399's mock.mjs.
export const BASE_CSS = `
nextjs-portal{display:none!important}
.mk-hidden{display:none!important}
.mk-iconbtn{display:inline-flex;align-items:center;justify-content:center;height:36px;width:36px;border-radius:6px;background:var(--surface);box-shadow:inset 0 0 0 1px var(--line-strong);color:var(--foreground);font-size:18px;line-height:1;letter-spacing:1px;flex-shrink:0}
.mk-sharebtn{display:inline-flex;align-items:center;gap:8px;height:36px;padding:0 12px;border-radius:6px;background:var(--surface);box-shadow:inset 0 0 0 1px var(--line-strong);color:var(--foreground);font-size:13px;font-weight:500}
.mk-dot{width:7px;height:7px;border-radius:9px;background:var(--success)}
.mk-link{font-size:13px;color:var(--muted);text-decoration:underline;text-decoration-color:var(--line-active);text-underline-offset:4px}
.mk-note{font-size:13px;color:var(--subtle)}
.mk-shell{max-width:1280px!important}
.mk-panes{display:grid;grid-template-columns:minmax(0,1fr) 384px;column-gap:24px;align-items:start}
.mk-left{display:flex;flex-direction:column;gap:24px;min-width:0}
.mk-right{position:sticky;top:16px;max-height:calc(100vh - 32px);display:flex;flex-direction:column;min-height:0}
.mk-right > section{min-height:0;overflow:auto}
`;

export async function open(browser, { state, url, phone, theme, w = 1280, h = 860, dsf = 2 }) {
  const opts = phone ? { ...PHONE } : { viewport: { width: w, height: h }, deviceScaleFactor: dsf };
  const ctx = await browser.newContext({ ...opts, colorScheme: theme, ...(state ? { storageState: state } : {}) });
  const p = await ctx.newPage();
  await p.goto(B + url, { waitUntil: "networkidle" });
  await p.addStyleTag({ content: BASE_CSS });
  await p.waitForTimeout(1200);
  return { ctx, p };
}

// #462 ⋯ menu, #463 Share button, #464 quieter rows (A) on the studio's project page.
export const studioPage = (p) => p.evaluate(() => {
  const q = (s, r = document) => r.querySelector(s);
  const qa = (s, r = document) => [...r.querySelectorAll(s)];
  const main = q("main");
  const header = main.querySelector(":scope div.flex.items-end.justify-between") ?? main.querySelector("div");
  const btnByText = (t, r = document) => qa("button, a", r).find((b) => b.textContent.trim() === t);
  for (const t of ["Edit details", "Approval record", "Record client review…"]) btnByText(t, header)?.classList.add("mk-hidden");
  const add = btnByText("Add track", header);
  if (add) {
    const actions = add.parentElement;
    const w = document.createElement("span"); w.className = "mk-iconbtn"; w.textContent = "⋯"; actions.append(w);
    const b = document.createElement("span"); b.className = "mk-sharebtn"; b.innerHTML = `<span class="mk-dot"></span>Share`; actions.prepend(b);
  }
  for (const l of ["Share with client", "Archive this project", "Delete this project"]) q(`section[aria-label="${l}"]`)?.classList.add("mk-hidden");
  const table = q('table[aria-label="Tracks"]');
  if (table) {
    qa('button[aria-label^="Rename"]', table).forEach((b) => b.classList.add("mk-hidden"));
    qa("tbody tr", table).forEach((tr) => {
      const up = qa("button", tr).find((b) => /^Upload/.test(b.getAttribute("aria-label") ?? ""));
      if (up && tr.getAttribute("aria-current") !== "true") up.style.visibility = "hidden";
    });
  }
});

// #465 on the client's review page: Approval record into the meta line, the email card as one line.
export const clientPage = (p) => p.evaluate(() => {
  const main = document.querySelector("main");
  const rec = [...main.querySelectorAll(":scope > p")].find((x) => x.textContent.includes("Approval record"));
  const meta = main.querySelector("h1")?.nextElementSibling;
  if (rec && meta) { const a = rec.querySelector("a"); meta.append(" · "); meta.append(a); a.className = "mk-link"; rec.remove(); }
  const em = document.querySelector('section[aria-label="New-version emails"]');
  if (em) { const line = document.createElement("p"); line.className = "mk-note"; line.innerHTML = `Want to hear when there's a new version? <span class="mk-link">Email me</span>`; em.replaceWith(line); }
});

// #471 A: two panes from 1280 px, comments on the right.
export const twoPanes = (p) => p.evaluate(() => {
  const shell = document.querySelector("main").closest("div.max-w-shell") ?? document.querySelector("div.max-w-shell");
  shell?.classList.add("mk-shell");
  if (window.innerWidth < 1280) return;
  const mix = document.querySelector('section[aria-label="Mix"]');
  const comments = document.querySelector('section[aria-label="Comments"]');
  if (!mix || !comments) return;
  const grid = document.createElement("div"); grid.className = "mk-panes";
  const left = document.createElement("div"); left.className = "mk-left";
  const right = document.createElement("aside"); right.className = "mk-right";
  mix.before(grid);
  let n = grid.nextElementSibling;
  while (n) { const next = n.nextElementSibling; if (n !== comments && n.tagName !== "FOOTER" && n.tagName !== "DIALOG") left.append(n); n = next; }
  right.append(comments);
  grid.append(left, right);
});

// Seek to a fraction of the track (clicking the well seeks and never starts playback), so the playhead isn't at 0.
export async function seek(p, frac) {
  const box = await p.getByRole("slider", { name: "Seek" }).first().boundingBox().catch(() => null);
  if (!box) return;
  await p.mouse.click(box.x + box.width * frac, box.y + box.height / 2);
  await p.mouse.move(0, 0);
  await p.waitForTimeout(300);
  await p.evaluate(() => document.activeElement?.blur());
}
