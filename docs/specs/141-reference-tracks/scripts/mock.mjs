// #141 mockups: the real track page (local stack, seeded by seed141.spec.ts) with injected markup in the design tokens
// for the A/B button and the picker's References group. Copy is a proposal, in our own words; artists and titles are
// made up. No app code changes. v1 of the seeded track is a loud file that stands in for a reference: picking it is a
// real switch (so the waveform, playhead and matched gain are real), then its label is rewritten as a reference.
// Run: node docs/specs/141-reference-tracks/scripts/mock.mjs <out dir> [filter]   with npm run dev on :3000.
// Paths are the cloud session's that made them (/tmp/s141/, /home/user/mixdown/).
import { chromium, devices } from "/home/user/mixdown/node_modules/playwright/index.mjs";
import { readFileSync, mkdirSync } from "node:fs";
const B = "http://localhost:3000";
const P = JSON.parse(readFileSync("/tmp/s141/paths.json"));
const OUT = process.argv[2] ?? "/tmp/s141/out";
const only = process.argv[3];
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });

const CSS = `
nextjs-portal{display:none!important}
.mk-ab{display:inline-flex;align-items:center;gap:8px;height:var(--spacing-control,36px);padding:0 12px;border-radius:6px;background:var(--surface);box-shadow:inset 0 0 0 1px var(--line-strong);font-size:14px;color:var(--foreground);white-space:nowrap;flex-shrink:0}
.mk-ab .to{font-family:var(--font-mono),ui-monospace,monospace;color:var(--muted);font-size:13px}
.mk-ab svg{display:block;color:var(--subtle)}
.mk-ref{flex-shrink:0;font-family:var(--font-mono),ui-monospace,monospace;font-size:11px;font-weight:500;letter-spacing:.04em;color:var(--muted);border-radius:4px;padding:1px 5px;box-shadow:inset 0 0 0 1px var(--line-strong)}
.mk-head{display:flex;justify-content:space-between;align-items:baseline;padding:8px 10px 2px;font-size:12px;font-weight:500;color:var(--subtle)}
.mk-hint{padding:0 10px 4px;font-size:12px;color:var(--faint)}
.mk-row{display:flex;align-items:flex-start;gap:8px;border-radius:6px;padding:7px 10px;font-size:14px;color:var(--foreground)}
.mk-row .nm{min-width:0;flex:1}
.mk-row .fn{display:block;font-family:var(--font-mono),ui-monospace,monospace;font-size:12px;color:var(--faint);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mk-row .dt{flex-shrink:0;color:var(--subtle)}
.mk-row .ck{display:flex;height:20px;width:16px;flex-shrink:0;align-items:center;color:var(--accent-text)}
.mk-add{width:100%;text-align:left;border-radius:6px;padding:7px 10px;font-size:14px;color:var(--muted)}
.mk-note{border-radius:6px;padding:12px 14px;font-size:14px;color:var(--subtle);box-shadow:inset 0 0 0 1px var(--line)}
.mk-note b{font-weight:500;color:var(--foreground)}
`;

const FLIP = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 5h10l-2.5-2.5M14 11H4l2.5 2.5"/></svg>`;
const CHECK = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5l3 3 6-7"/></svg>`;
const ab = (to) => `<span class="mk-ab" data-mk="ab" title="Flip to ${to} (B)">${FLIP}A/B <span class="to">${to}</span></span>`;
const REFS = [
  { name: "Marlow Fen – Copper Season", file: "copper_season.mp3", date: "Dec 12" },
  { name: "Lisle & the Tideway – North Rooms", file: "north_rooms.mp3", date: "Dec 12" },
];
const refRows = (selected) =>
  REFS.map((r, i) => `<div class="mk-row"><span class="ck">${i === selected ? CHECK : ""}</span><span class="nm"><span style="display:flex;gap:6px;align-items:baseline"><span class="mk-ref">REF</span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${r.name}</span></span><span class="fn" style="padding-left:calc(3ch + 16px)">${r.file}</span></span><span class="dt">${r.date}</span></div>`).join("");

async function open({ phone, theme, client }) {
  const ctx = await browser.newContext({
    ...(phone ? { ...devices["iPhone 13"], viewport: { width: 390, height: 844 } } : { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 }),
    storageState: client ? undefined : "/tmp/s141/state.json",
  });
  await ctx.addCookies([{ name: "mixdown-theme", value: theme, url: B }]);
  return ctx;
}

const go = async (p, url) => {
  await p.goto(new URL(url, B).href);
  await p.waitForLoadState("networkidle").catch(() => {});
  await p.addStyleTag({ content: CSS });
  await p.waitForTimeout(800);
};
const trigger = (p) => p.locator('button[aria-haspopup="listbox"]').first();

async function playAt(p, at) {
  await p.getByTestId("play-pause").click();
  await p.waitForTimeout(400);
  await p.evaluate((at) => { for (const a of document.querySelectorAll("audio")) a.currentTime = at; }, at);
  await p.waitForTimeout(900);
}

/** Picks a version by number from the real picker (a real, seamless switch). */
async function pick(p, n) {
  await trigger(p).click();
  await p.getByRole("option", { name: new RegExp(`^v${n}\\b`) }).click();
  await p.waitForTimeout(1200);
}

/** The A/B button right after the picker. */
const addAB = (p, to) => p.evaluate((html) => {
  // A phone keeps the flip icon and the target only, so the version's name keeps its room.
  if (innerWidth < 640) html = html.replace("A/B ", "");
  const root = document.querySelector('button[aria-haspopup="listbox"]').parentElement;
  root.insertAdjacentHTML("afterend", html);
  const wrap = root.parentElement; wrap.style.display = "flex"; wrap.style.gap = "8px"; wrap.style.alignItems = "center";
  root.style.minWidth = "0";
}, ab(to));

/** Rewrites the trigger to show reference `i` (after v1, the stand-in, was picked) and hides Download. */
const showRef = (p, i) => p.evaluate(({ r }) => {
  const t = document.querySelector('button[aria-haspopup="listbox"]');
  const [num, name] = t.querySelectorAll("span");
  num.outerHTML = '<span class="mk-ref">REF</span>';
  t.querySelectorAll("span")[1].textContent = r.name;
  for (const b of document.querySelectorAll("button, a")) if (["Download", "Make v1 current"].includes(b.textContent.trim())) b.style.display = "none";
}, { r: REFS[i] });

/** The comment box gives way to one line on a reference. */
const noComments = (p) => p.evaluate(() => {
  const box = document.querySelector('textarea[placeholder="Comment at the playhead…"]');
  const host = box.closest("form") ?? box.parentElement;
  host.outerHTML = '<p class="mk-note">References take no comments. <b>A/B</b> back to v3 to comment on the mix.</p>';
});

/** Opens the picker, hides v1 (the stand-in) and adds the References group and "Add reference…". */
async function menuWithRefs(p, { studio = true, selected = -1 } = {}) {
  await trigger(p).click();
  await p.waitForTimeout(300);
  await p.evaluate(({ rows, studio }) => {
    const list = document.querySelector('[role="listbox"]');
    for (const li of list.querySelectorAll('[role="option"]')) if (/^v1\b/.test(li.getAttribute("aria-label"))) li.remove();
    const head = list.previousElementSibling; head.textContent = `${list.children.length} versions`;
    list.insertAdjacentHTML("afterend", `<div style="margin-top:4px;border-top:1px solid var(--line);padding-top:4px"><div class="mk-head"><span>2 references · whole project</span></div><div class="mk-hint">${studio ? "Your client can play these too. Nobody can download them." : "Songs to compare the mix with. Matched for loudness."}</div>${rows}</div>`);
    const manage = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Manage versions…");
    if (manage) manage.insertAdjacentHTML("beforebegin", '<div class="mk-add">Add reference…</div>');
  }, { rows: refRows(selected), studio });
  await p.waitForTimeout(200);
}

const FRAMES = {
  // v3 playing, with the A/B button (it flips to v2, heard just before).
  async ab(p) { await go(p, P.t1); await pick(p, 2); await pick(p, 3); await playAt(p, 52); await addAB(p, "v2"); },
  // The picker open: versions, then the project's references, and "Add reference…" (studio).
  async menu(p) { await go(p, P.t1); await playAt(p, 52); await addAB(p, "v2"); await menuWithRefs(p); },
  // A reference playing: its own waveform and playhead, matched (lowered) for loudness; no Download, no comments.
  async ref(p) { await go(p, P.t1); await playAt(p, 52); await pick(p, 1); await p.evaluate(() => { for (const a of document.querySelectorAll("audio")) if (!a.paused) a.currentTime = 71; }); await p.waitForTimeout(700); await showRef(p, 0); await addAB(p, "v3"); await noComments(p); },
};

const variants = [
  ...["ab", "menu", "ref"].flatMap((f) => ["dark", "light"].map((theme) => ({ f, theme, phone: false }))),
  ...["menu", "ref"].flatMap((f) => ["dark", "light"].map((theme) => ({ f, theme, phone: true }))),
];

for (const v of variants) {
  const name = `${v.f}-${v.phone ? "phone" : "desktop"}-${v.theme}`;
  if (only && !name.includes(only)) continue;
  const ctx = await open(v);
  const p = await ctx.newPage();
  await FRAMES[v.f](p);
  if (v.phone) await p.evaluate(() => { document.querySelector('button[aria-haspopup="listbox"]').scrollIntoView({ block: "start" }); window.scrollTo(0, window.scrollY - 24); });
  await p.waitForTimeout(200);
  await p.screenshot({ path: `${OUT}/${name}.png` });
  console.log(name);
  await ctx.close();
}

// The client's page (Listen only), a reference playing, desktop dark.
if (!only || "client".includes(only)) {
  const ctx = await open({ phone: false, theme: "dark", client: true });
  const p = await ctx.newPage();
  await go(p, P.link);
  await p.getByRole("button", { name: "Listen" }).click();
  await p.waitForLoadState("networkidle").catch(() => {});
  await p.waitForTimeout(1500);
  await p.addStyleTag({ content: CSS });
  await playAt(p, 52); await pick(p, 1);
  await p.evaluate(() => { for (const a of document.querySelectorAll("audio")) if (!a.paused) a.currentTime = 71; });
  await p.waitForTimeout(700);
  await showRef(p, 0); await addAB(p, "v3"); await noComments(p);
  await p.screenshot({ path: `${OUT}/client-ref-desktop-dark.png` });
  console.log("client-ref-desktop-dark");
  await ctx.close();
}
await browser.close();
