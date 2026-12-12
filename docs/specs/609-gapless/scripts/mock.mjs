// #609 mockups: the real track pages (local stack, seeded by seed.spec.ts) driven to a moment around a track change,
// with injected markup in the design tokens for the options. Copy is a proposal, in our own words. No app code changes.
// Run: node docs/specs/609-gapless/scripts/mock.mjs <out dir> [filter]   with npm run dev on http://localhost:3000.
// Paths are the cloud session's that made them (/tmp/s609/, /home/user/mixdown/).
import { chromium, devices } from "/home/user/mixdown/node_modules/playwright/index.mjs";
import { readFileSync, mkdirSync } from "node:fs";
const B = "http://localhost:3000";
const P = JSON.parse(readFileSync("/tmp/s609/paths.json"));
const OUT = process.argv[2] ?? "/tmp/s609/out";
const only = process.argv[3];
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });

const CSS = `
nextjs-portal{display:none!important}
.mk-strip{display:flex;align-items:center;justify-content:space-between;gap:12px;border-radius:6px;background:var(--surface-sunken);padding:8px 12px;font-size:14px;color:var(--foreground)}
.mk-strip .k{color:var(--subtle)} .mk-strip .n{font-family:var(--font-mono),ui-monospace,monospace;color:var(--muted);margin-right:6px}
.mk-strip .t{font-family:var(--font-mono),ui-monospace,monospace;color:var(--muted);margin-left:8px}
.mk-btn{display:inline-flex;align-items:center;height:30px;padding:0 10px;border-radius:6px;border:1px solid var(--line-strong);background:var(--surface);font-size:13px;color:var(--foreground)}
.mk-note{font-size:13px;color:var(--subtle)}
.mk-on{display:inline-flex;align-items:center;justify-content:center;height:36px;padding:0 10px;gap:6px;border-radius:999px;font-size:13px;font-weight:500;color:var(--primary);border:1px solid var(--primary)}
.mk-on svg{display:block}
`;

async function open({ phone, theme, client }) {
  const ctx = await browser.newContext({
    ...(phone ? { ...devices["iPhone 13"], viewport: { width: 390, height: 844 } } : { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 }),
    storageState: client ? undefined : "/tmp/s609/state.json",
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

/** Plays the page's track from `at` seconds (and leaves it playing unless `pause`). */
async function playAt(p, at, pause = false) {
  await p.getByTestId("play-pause").click();
  await p.waitForTimeout(400);
  await p.evaluate((at) => { for (const a of document.querySelectorAll("audio")) a.currentTime = at; }, at);
  await p.waitForTimeout(900);
  if (pause) await p.getByTestId("play-pause").click();
  await p.waitForTimeout(300);
}

async function draft(p, text) {
  const box = p.getByPlaceholder("Comment at the playhead…");
  await box.click();
  await box.fill(text);
  await p.waitForTimeout(300);
}

/** Puts `html` right after the transport row, or before it with `before`. */
const inject = (p, html, before = false) =>
  p.evaluate(({ html, before }) => {
    const t = document.querySelector('[data-testid="transport"]');
    t.insertAdjacentHTML(before ? "beforebegin" : "afterend", html);
  }, { html, before });

const NOW_PLAYING = `<div class="mk-strip" style="margin-top:12px"><span><span class="k">Now playing</span>&nbsp; <span class="n">03</span>Glasshouse<span class="t">0:04</span></span><span class="mk-btn">Go to it</span></div>`;
const PAUSED_NOTE = `<p class="mk-note" style="margin-top:8px">Stopped at the end while you write. Play goes on with <span style="color:var(--foreground)">03 Glasshouse</span>.</p>`;
const PLAY_ON = `<span class="mk-on" title="Play on: the next track starts when this one ends" aria-pressed="true"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2 5h9l-2.5-2.5M14 11H5l2.5 2.5"/></svg>Play on</span>`;

const FRAMES = {
  // The last seconds of track 2, playing.
  async end(p) { await go(p, P.t2); await playAt(p, 147.6); },
  // The same page a moment later: track 3 plays, and the page follows it (title, waveform, comments, row, URL).
  async after(p) { await go(p, P.t3); await playAt(p, 1.2); },
  // A: writing a comment at the join. The page stays with the comment; the audio goes on into track 3 (drawn just
  // before track 2's end, playing, with the strip that appears once track 3 takes over).
  async draftA(p) {
    await go(p, P.t2); await playAt(p, 140); await draft(p, "Can the outro ring out a bar longer?");
    await p.evaluate(() => { for (const a of document.querySelectorAll("audio")) a.currentTime = 149.2; });
    await p.waitForTimeout(400);
    await inject(p, NOW_PLAYING);
  },
  // B: writing a comment at the join. Play stops at the end of the track; Play goes on with the next.
  async draftB(p) {
    await go(p, P.t2); await playAt(p, 146.5, true); await draft(p, "Can the outro ring out a bar longer?");
    await p.evaluate(() => { for (const a of document.querySelectorAll("audio")) a.currentTime = 150; });
    await p.waitForTimeout(500);
    await inject(p, PAUSED_NOTE);
  },
  // Setting B: a Play on switch beside Next (on by default, remembered in this browser).
  async toggle(p) {
    await go(p, P.t2); await playAt(p, 62);
    await p.evaluate((html) => document.querySelector('[data-testid="next-track"]').insertAdjacentHTML("afterend", html), PLAY_ON);
  },
};

const variants = [
  ...["end", "after", "draftA", "draftB", "toggle"].flatMap((f) => ["dark", "light"].map((theme) => ({ f, theme, phone: false }))),
  ...["after", "draftB"].flatMap((f) => ["dark", "light"].map((theme) => ({ f, theme, phone: true }))),
];

for (const v of variants) {
  const name = `${v.f}-${v.phone ? "phone" : "desktop"}-${v.theme}`;
  if (only && !name.includes(only)) continue;
  const ctx = await open(v);
  const p = await ctx.newPage();
  await FRAMES[v.f](p);
  // A phone shows the player from the track's title down.
  if (v.phone) await p.evaluate(() => document.querySelector('[data-testid="transport"]').closest("section, article, div[class*='rounded']").scrollIntoView({ block: "start" }));
  if (v.phone) await p.evaluate(() => window.scrollTo(0, window.scrollY - 110));
  await p.waitForTimeout(200);
  await p.screenshot({ path: `${OUT}/${name}.png` });
  console.log(name);
  await ctx.close();
}

// The client's page after the change (Listen only), desktop dark and phone dark.
if (!only || "client".includes(only)) {
  for (const phone of [false, true]) {
    const ctx = await open({ phone, theme: "dark", client: true });
    const p = await ctx.newPage();
    await go(p, P.link);
    await p.getByRole("button", { name: "Listen" }).click();
    await p.waitForLoadState("networkidle").catch(() => {});
    await p.waitForTimeout(1500);
    // The review page opens on the first track; go to the third, as play-on would.
    await p.getByTestId("next-track").click(); await p.waitForTimeout(1500);
    await p.getByTestId("next-track").click(); await p.waitForTimeout(1500);
    await p.addStyleTag({ content: CSS });
    await playAt(p, 1.2);
    if (phone) await p.evaluate(() => document.querySelector('[data-testid="transport"]').closest("section, article, div[class*='rounded']").scrollIntoView({ block: "start" }));
    if (phone) await p.evaluate(() => window.scrollTo(0, window.scrollY - 110));
    const name = `client-after-${phone ? "phone" : "desktop"}-dark`;
    await p.screenshot({ path: `${OUT}/${name}.png` });
    console.log(name);
    await ctx.close();
  }
}
await browser.close();
