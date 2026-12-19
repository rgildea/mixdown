// #537 mockups: the real pages (local stack) with their main content replaced or extended by injected markup in the
// design tokens, and the invite email as a standalone page in the app emails' layout. Not app code, not a test. Copy
// is a proposal, in our own words. Paths are absolute to the cloud session that made them (/tmp/s537/,
// /home/user/mixdown/). Needs: walk.mts run first (/tmp/s537/new-state.json, a signed-in new engineer), seed.spec.ts
// run (/tmp/s537/paths.json, state.json) and the three comments its header names. Usage: node mock.mts <out-dir> [filter]
import { chromium, devices } from "/home/user/mixdown/node_modules/playwright/index.mjs";
import { readFileSync, mkdirSync } from "node:fs";
const B = "http://localhost:3000", O = "/tmp/s537/";
const dir = process.argv[2] ?? O + "mk"; mkdirSync(dir, { recursive: true });
const only = process.argv[3];
const P = JSON.parse(readFileSync(O + "paths.json"));
const PHONE = devices["iPhone 13"];
const browser = await chromium.launch();
const CSS = `
nextjs-portal{display:none!important}
.mk-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;height:36px;padding:0 16px;border-radius:6px;font-size:14px;font-weight:500;white-space:nowrap;background:var(--surface);color:var(--foreground);box-shadow:inset 0 0 0 1px var(--line-strong);text-decoration:none}
.mk-btn.p{background:var(--primary);color:var(--on-primary);box-shadow:none}
.mk-btn.lg{height:44px;padding:0 20px;font-size:15px}
.mk-btn.sm{height:30px;padding:0 10px;font-size:13px}
.mk-a{font-size:14px;color:var(--muted);text-decoration:underline;text-decoration-color:var(--line-active);text-underline-offset:4px}
.mk-a.s{color:var(--subtle)}.mk-a.d{color:var(--danger)}
.mk-tag{display:inline-flex;align-items:center;gap:6px;height:22px;padding:0 8px;border-radius:6px;font-size:12px;font-weight:500;white-space:nowrap;background:var(--surface-raised);color:var(--muted);box-shadow:inset 0 0 0 1px var(--line-strong)}
.mk-tag.a{background:var(--accent-surface);color:var(--accent-text);box-shadow:inset 0 0 0 1px var(--accent-line)}
.mk-dot{width:6px;height:6px;border-radius:9px;background:var(--primary)}
.mk-mono{font-family:var(--font-mono),ui-monospace,monospace}
.mk-label{font-size:14px;font-weight:500;color:var(--foreground)}
.mk-hint{font-size:12px;line-height:16px;color:var(--subtle)}
.mk-in{display:flex;align-items:center;height:38px;padding:0 12px;border-radius:6px;border:1px solid var(--line-strong);background:var(--surface-sunken);font-size:14px;color:var(--foreground)}
.mk-in.ph{color:var(--faint)}
.mk-area{min-height:64px;padding:10px 12px;border-radius:6px;border:1px solid var(--line-active);background:var(--surface-sunken);font-size:14px;color:var(--foreground)}
.mk-area.ph{color:var(--faint);border-color:var(--line-strong)}
.mk-card{border:1px solid var(--line);border-radius:10px;background:var(--surface);padding:20px}
.mk-rows>div{display:flex;gap:12px;padding:12px 0;border-top:1px solid var(--line)}
.mk-rows>div:first-child{border-top:0;padding-top:0}
.mk-num{font-family:var(--font-mono),ui-monospace,monospace;font-size:12px;color:var(--subtle);padding-top:2px;min-width:18px}
.mk-reply{margin:6px 0 0 6px;padding:2px 0 2px 14px;border-left:2px solid var(--line-strong);display:flex;flex-direction:column;gap:10px}
.mk-reply .who{display:flex;align-items:baseline;gap:8px;font-size:14px}
.mk-reply p{margin:0;font-size:15px;line-height:22px}
.mk-studio{display:inline-flex;align-items:center;height:18px;padding:0 6px;border-radius:4px;font-size:11px;font-weight:500;color:var(--muted);box-shadow:inset 0 0 0 1px var(--line-strong)}
.mk-time{font-size:12px;color:var(--subtle)}
.mk-acts{display:flex;gap:16px;font-size:14px}
.mk-new{display:inline-flex;align-items:center;height:18px;padding:0 6px;border-radius:4px;font-size:11px;font-weight:600;background:var(--accent-surface);color:var(--accent-text);box-shadow:inset 0 0 0 1px var(--accent-line)}
`;
const variants = (phones, lights = true) => [[false, "dark"], ...(lights ? [[false, "light"]] : []), ...(phones ? [[true, "dark"], ...(lights ? [[true, "light"]] : [])] : [])];
async function open(phone, theme, state) {
  const ctx = await browser.newContext({ ...(phone ? { ...PHONE, viewport: { width: 390, height: 664 }, deviceScaleFactor: 2 } : { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 }), storageState: state, colorScheme: theme });
  await ctx.addCookies([{ name: "mixdown-theme", value: theme, url: B }]);
  return ctx;
}
const settle = (p) => p.waitForLoadState("networkidle").catch(() => {}).then(() => p.waitForTimeout(900));
const key = (phone, theme) => `${phone ? "phone" : "desktop"}-${theme}`;
const frames = [];
const frame = (name, opts, fn) => frames.push({ name, ...opts, fn });
async function page(phone, theme, url, state) {
  const ctx = await open(phone, theme, state); const p = await ctx.newPage();
  await p.goto(B + url); await settle(p); await p.addStyleTag({ content: CSS });
  return { ctx, p };
}
// Replace the page's <main> with markup.
const setMain = (p, html, cls) => p.evaluate(([h, c]) => { const m = document.querySelector("main"); m.className = c; m.innerHTML = h; }, [html, cls]);

// ---------- Home page (#378) ----------
const LEAD = "Send mixes to your client, get comments pinned to the exact moment, and get every track approved. Your client needs no account and no app: they open a link and listen in full quality.";
const homeTop = (signedIn) => `
<div style="display:flex;flex-direction:column;gap:20px;max-width:640px">
  <span class="mk-tag a" style="width:fit-content"><span class="mk-dot"></span>Private beta · invite only</span>
  <h1 class="text-display font-semibold" style="margin:0">Mix review and approval, by link.</h1>
  <p class="text-muted" style="margin:0;font-size:17px;line-height:26px">${LEAD}</p>
  <div style="display:flex;flex-wrap:wrap;align-items:center;gap:12px 20px">
    ${signedIn ? `<a class="mk-btn p lg">Your projects</a>` : `<a class="mk-btn p lg">Sign in</a><span class="mk-hint" style="font-size:13px">Engineers sign in with the address they were invited with.</span>`}
  </div>
  ${signedIn ? "" : `<p class="text-sm text-subtle" style="margin:0">Got a link from your engineer? Open it from their message: there's nothing to sign in to.</p>`}
</div>`;
const homeRows = `
<section aria-label="What it does" style="max-width:720px;display:flex;flex-direction:column;gap:12px">
  <h2 class="text-heading font-semibold" style="margin:0">What it does</h2>
  <div class="mk-card"><div class="mk-rows">
    <div><span class="mk-num">01</span><div><div class="mk-label">One review, one email</div><div class="text-sm text-muted">Your client goes through the whole project, approves or asks for changes on each track, and sends it once.</div></div></div>
    <div><span class="mk-num">02</span><div><div class="mk-label">Louder doesn't win</div><div class="text-sm text-muted">Versions play at matched loudness by default, and the page shows the gain it applied.</div></div></div>
    <div><span class="mk-num">03</span><div><div class="mk-label">A record of who approved what</div><div class="text-sm text-muted">Name, time, version and file fingerprint for every approval, printable, and your client sees it too.</div></div></div>
  </div></div>
</section>`;
const homeFoot = `
<footer style="margin-top:24px;display:flex;flex-wrap:wrap;gap:8px 20px;border-top:1px solid var(--line);padding-top:14px;font-size:12px;color:var(--subtle)">
  <span>Built in the open: <a class="mk-a s mk-mono" style="font-size:12px">github.com/rgildea/mixdown</a></span>
  <a class="mk-a s" style="font-size:12px">License (FSL-1.1-MIT)</a>
  <a class="mk-a s" style="font-size:12px">How it's built</a>
  <a class="mk-a s" style="font-size:12px">Terms and privacy</a>
</footer>`;
async function home(p, signedIn, rows) {
  // The login page's shell (wordmark + theme switch) is the link pages' header; a signed-in visitor gets the app header.
  await setMain(p, `<div style="display:flex;flex-direction:column;gap:${rows ? 48 : 32}px;flex:1;justify-content:${rows ? "flex-start" : "center"};padding:${rows ? "56px 0 0" : "0"}">${homeTop(signedIn)}${rows ? homeRows : ""}</div>${homeFoot}`,
    "flex w-full flex-1 flex-col gap-10 py-10");
}
for (const [phone, theme] of variants(true)) {
  frame(`H-B-signed-out-${key(phone, theme)}`, {}, async () => { const { ctx, p } = await page(phone, theme, "/login"); await home(p, false, true); return { ctx, p, full: true }; });
}
frame("H-A-signed-out-desktop-dark", {}, async () => { const { ctx, p } = await page(false, "dark", "/login"); await home(p, false, false); return { ctx, p, full: true }; });
frame("H-A-signed-out-phone-dark", {}, async () => { const { ctx, p } = await page(true, "dark", "/login"); await home(p, false, false); return { ctx, p, full: true }; });
for (const [phone, theme] of [[false, "dark"], [true, "dark"]]) {
  frame(`H-B-signed-in-${key(phone, theme)}`, {}, async () => {
    const { ctx, p } = await page(phone, theme, "/projects", O + "new-state.json");
    // The app header as it is; the page under it.
    await setMain(p, `<div style="display:flex;flex-direction:column;gap:48px;padding-top:24px">${homeTop(true)}${homeRows}</div>${homeFoot}`, "flex w-full flex-col gap-10");
    return { ctx, p, full: true };
  });
}

// ---------- First sign-in: Terms (#734) ----------
const SHORT = "Mixdown is a free, invite-only beta. Your mixes stay yours, keep your own copies, only share audio you're allowed to, and anyone with a review link can listen, comment and approve. We store as little as we can and never sell it.";
const termsBlock = (again) => `
<section aria-label="Beta terms" style="display:flex;flex-direction:column;gap:10px">
  ${again ? "" : `<h2 class="text-heading font-semibold" style="margin:0">Beta terms</h2>`}
  <div style="border-left:3px solid var(--accent-line);padding:2px 0 2px 12px;font-size:14px;line-height:21px;color:var(--muted)">${SHORT}</div>
  <a class="mk-a" style="width:fit-content">Read the terms and privacy notice <span class="mk-hint">(version beta-2, 2 December 2026)</span></a>
</section>`;
const profileBlock = `
<section aria-label="How clients see you" style="display:flex;flex-direction:column;gap:14px">
  <div><h2 class="text-heading font-semibold" style="margin:0">How clients see you</h2><div class="mk-hint" style="font-size:13px;margin-top:2px">Both optional. You can change them later in Profile.</div></div>
  <div style="display:flex;flex-direction:column;gap:6px"><label class="mk-label">Your name</label><div class="mk-in">Jo Novak</div><div class="mk-hint">On your comments, with a Studio tag. Clients never see your email.</div></div>
  <div style="display:flex;flex-direction:column;gap:6px"><label class="mk-label">Studio name</label><div class="mk-in ph">e.g. Northside Studio</div><div class="mk-hint">On every review link and email your clients get. Empty, a link says "Mixes have been shared with you".</div></div>
</section>`;
const acts = (again) => `
<div style="display:flex;flex-direction:column;gap:10px">
  <a class="mk-btn p lg" style="width:100%">Agree and continue</a>
  <p class="mk-hint" style="margin:0;font-size:13px">${again ? "Not now? <a class=\"mk-a s\" style=\"font-size:13px\">Sign out</a>. Your projects stay as they are." : "Signed in as <span class=\"mk-mono\">jo.new@example.test</span> · <a class=\"mk-a s\" style=\"font-size:13px\">Sign out</a>"}</p>
</div>`;
async function terms(p, variant) {
  const again = variant === "again";
  const head = again
    ? `<div><h1 class="text-title font-semibold" style="margin:0">The beta terms changed</h1><p class="text-muted" style="margin:6px 0 0">They were updated on 2 December 2026. Agree to the new version to get back to your projects.</p></div>`
    : `<div><h1 class="text-title font-semibold" style="margin:0">Welcome to Mixdown</h1><p class="text-muted" style="margin:6px 0 0">${variant === "B" ? "Two things before your projects." : "One thing before your projects."}</p></div>`;
  await setMain(p, `${head}${variant === "B" ? profileBlock : ""}${termsBlock(again)}${acts(again)}`, "mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-7 py-10");
}
for (const [phone, theme] of variants(true)) frame(`T-B-welcome-${key(phone, theme)}`, {}, async () => { const { ctx, p } = await page(phone, theme, "/login"); await terms(p, "B"); return { ctx, p, full: true }; });
frame("T-A-terms-only-desktop-dark", {}, async () => { const { ctx, p } = await page(false, "dark", "/login"); await terms(p, "A"); return { ctx, p, full: true }; });
for (const [phone, theme] of [[false, "dark"], [false, "light"], [true, "dark"]]) frame(`T-again-${key(phone, theme)}`, {}, async () => { const { ctx, p } = await page(phone, theme, "/login"); await terms(p, "again"); return { ctx, p, full: true }; });

// ---------- Invite email (#733) ----------
const L = { bg: "#f6f3ee", surface: "#ffffff", fg: "#1a1815", muted: "#4f4a43", subtle: "#655f56", line: "#e3ded5", accentLine: "#ecc78f", primary: "#e39a3b", onPrimary: "#1a1206" };
const DARK = `@media (prefers-color-scheme: dark){.bg{background:#141311!important}.card{background:#1b1a17!important;border-color:#2b2925!important}.fg{color:#ece7de!important}.muted{color:#b5aea3!important}.subtle{color:#9a9388!important}.wm{background:#ece7de!important}.cta{background:#e8a54b!important;color:#1a1206!important}.lead{border-color:#5c4321!important}.row{border-color:#2b2925!important}}`;
const bar = (h, c) => `<span class="${c === L.primary ? "" : "wm"}" style="display:inline-block;width:3px;height:${h}px;margin-right:2px;border-radius:2px;background:${c};vertical-align:middle"></span>`;
const WM = `${bar(7, L.fg)}${bar(16, L.fg)}${bar(11, L.primary)}${bar(5, L.fg)}&nbsp;`;
function email({ subject, heading, sub, lead, body, cta, hint, footer }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><title>${subject}</title><style>${DARK}</style></head>
<body class="bg" style="margin:0;padding:0;background:${L.bg};font-family:-apple-system,'Segoe UI',Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="bg" style="background:${L.bg}"><tr><td align="center" style="padding:24px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
<tr><td class="fg" style="padding:0 0 16px;font-size:18px;font-weight:600;color:${L.fg}">${WM}Mixdown</td></tr>
<tr><td class="card" style="background:${L.surface};border:1px solid ${L.line};border-radius:10px;padding:20px">
<div class="fg" style="font-size:18px;line-height:26px;font-weight:600;color:${L.fg}">${heading}</div>
<div class="subtle" style="font-size:13px;color:${L.subtle};margin-top:2px">${sub}</div>
${lead ? `<div class="lead fg" style="border-left:3px solid ${L.accentLine};padding:2px 0 2px 12px;margin-top:14px;font-size:14px;line-height:20px;color:${L.fg}">${lead}</div>` : ""}
${body ? `<div class="muted" style="font-size:15px;line-height:22px;color:${L.muted};margin-top:14px">${body}</div>` : ""}
<div style="margin-top:16px"><a class="cta" href="#" style="display:inline-block;background:${L.primary};color:${L.onPrimary};text-decoration:none;font-weight:500;font-size:14px;padding:10px 16px;border-radius:6px">${cta}</a></div>
<div class="subtle" style="font-size:12px;line-height:16px;color:${L.subtle};margin-top:8px">${hint}</div>
</td></tr>
<tr><td class="subtle" style="padding:16px 4px 0;font-size:12px;line-height:18px;color:${L.subtle}">${footer}</td></tr>
</table></td></tr></table></body></html>`;
}
const INVITE = {
  subject: "Ryan invited you to the Mixdown beta",
  heading: "You're invited to the Mixdown beta",
  sub: "From Ryan, who runs Mixdown",
  lead: null,
  body: "Mixdown is where you send mixes to clients, get comments at the exact moment, and get every track approved. Your account for <b class=\"fg\" style=\"color:#1a1815\">jo.new@example.test</b> is ready: no password, just this button.",
  cta: "Sign in to Mixdown",
  hint: "The button works once, within an hour, on any device. After that, get a new link at mixdown.audio/login with this address.",
  footer: "You're getting this because Ryan invited this address to the Mixdown private beta.<br>Not expecting it? Ignore it: nothing happens until you sign in.",
};
const SIGNIN = {
  subject: "Your Mixdown sign-in link",
  heading: "Sign in to Mixdown",
  sub: "For jo.new@example.test",
  body: null,
  cta: "Sign in to Mixdown",
  hint: "The button works once, within an hour, on any device.",
  footer: "Didn't ask for this? Ignore it: nobody can sign in without this email.",
};
for (const [phone, theme] of variants(true)) {
  frame(`E-invite-${key(phone, theme)}`, {}, async () => { const ctx = await open(phone, theme); const p = await ctx.newPage(); await p.setContent(email(INVITE)); return { ctx, p, full: true }; });
}
for (const [phone, theme] of [[false, "dark"], [false, "light"], [true, "light"]]) {
  frame(`E-signin-${key(phone, theme)}`, {}, async () => { const ctx = await open(phone, theme); const p = await ctx.newPage(); await p.setContent(email(SIGNIN)); return { ctx, p, full: true }; });
}

// ---------- Comment replies (#266) ----------
const track = `${P.project}?track=${P.track}`;
// acts: "own" = Edit and Delete (the author), "del" = Delete only (a studio member on someone else's reply), "" = none.
const reply = (who, studio, time, body, { acts = "", isNew = false } = {}) => `
<div><div class="who"><span class="font-medium">${who}</span>${studio ? `<span class="mk-studio">Studio</span>` : ""}<span class="mk-time">${time}</span>${isNew ? `<span class="mk-new">New</span>` : ""}</div>
<p>${body}</p>${acts ? `<div class="mk-acts" style="margin-top:4px">${acts === "own" ? `<a class="mk-a s">Edit</a>` : ""}<a class="mk-a d">Delete</a></div>` : ""}</div>`;
const replyBox = (to) => `<div style="display:flex;flex-direction:column;gap:8px"><div class="mk-area">Pulled it down 1 dB from the pre-chorus on. Coming in v2 tonight.</div>
<div style="display:flex;align-items:center;gap:12px"><a class="mk-btn p sm">Send reply</a><a class="mk-a s">Cancel</a><span class="mk-hint" style="margin-left:auto">Replying to ${to} · no timestamp</span></div></div>`;
// Injects into the real comment list: adds Reply to each top-level comment's actions and replies under some.
async function threads(p, { open1 = true, box = false, deleted = false, newOnResolved = false, client = false } = {}) {
  await p.evaluate(([o]) => {
    const lis = [...document.querySelectorAll("#comments li[data-comment-id], [aria-label='Comments'] li[data-comment-id]")];
    for (const li of lis) {
      let acts = li.querySelector(".mt-0\\.5.flex");
      if (!acts) { li.querySelector("p")?.insertAdjacentHTML("afterend", `<div class="mt-0.5 flex gap-4"></div>`); acts = li.querySelector(".mt-0\\.5.flex"); }
      if (acts && !acts.querySelector(".mk-r")) acts.insertAdjacentHTML("afterbegin", `<button class="mk-r text-sm text-subtle underline decoration-line-active underline-offset-4">Reply</button>`);
    }
    const [kick, vocal, delay] = lis;
    if (o.deleted && kick) {
      kick.innerHTML = `<div class="flex flex-wrap items-baseline gap-2"><span class="rounded-marker px-1.5 py-px font-mono text-xs font-medium leading-4 bg-surface-raised text-subtle">0:42</span><span class="text-sm italic text-subtle">Comment deleted</span></div>` + o.kickReplies;
    }
    if (vocal) {
      if (o.open1) vocal.insertAdjacentHTML("beforeend", o.vocalReplies);
      else vocal.querySelector(".mt-0\\.5.flex")?.insertAdjacentHTML("beforeend", `<button class="text-sm text-muted" style="margin-left:auto">2 replies ▾</button>`);
    }
    if (o.newOnResolved && delay) delay.insertAdjacentHTML("beforeend", o.delayReplies);
  }, [{ open1, deleted, newOnResolved,
    vocalReplies: `<div class="mk-reply">${reply("R.G.", client, "40 min ago", "Agreed, it's riding the compressor too hard there. I'll pull it back.", { acts: client ? "" : "own" })}${reply("J.M.", false, "12 min ago", "Thanks! Keep the ad-libs where they are though.", { acts: client ? "own" : "del" })}${box ? replyBox("J.M.") : ""}</div>`,
    kickReplies: `<div class="mk-reply">${reply("J.M.", false, "1 hour ago", "Feels right on the laptop, will check in the car.", { acts: "del" })}</div>`,
    delayReplies: `<div class="mk-reply">${reply("J.M.", false, "5 min ago", "Could it be a touch longer in the last chorus?", { acts: "del", isNew: true })}</div>`,
  }]);
  await p.waitForTimeout(200);
}
for (const [phone, theme] of variants(true)) {
  frame(`R1-thread-${key(phone, theme)}`, {}, async () => {
    const { ctx, p } = await page(phone, theme, track, O + "state.json");
    await threads(p, { box: true });
    if (phone) await p.locator("#comments").scrollIntoViewIfNeeded();
    return { ctx, p, full: !phone, clip: phone ? "#comments" : null };
  });
}
for (const [phone, theme] of [[false, "dark"], [false, "light"], [true, "dark"]]) {
  frame(`R2-deleted-and-resolved-${key(phone, theme)}`, {}, async () => {
    const { ctx, p } = await page(phone, theme, track, O + "state.json");
    await threads(p, { deleted: true, newOnResolved: true });
    return { ctx, p, full: !phone, clip: phone ? "#comments" : null };
  });
}
frame("R3-collapsed-desktop-dark", {}, async () => {
  const { ctx, p } = await page(false, "dark", track, O + "state.json");
  await threads(p, { open1: false });
  return { ctx, p, full: true };
});
// The client's review page: same thread, the client's own reply with Edit and Delete.
for (const [phone, theme] of [[false, "dark"], [true, "dark"], [true, "light"]]) {
  frame(`R4-client-${key(phone, theme)}`, {}, async () => {
    const ctx = await open(phone, theme); const p = await ctx.newPage();
    await p.goto(B + P.link); await settle(p);
    await p.getByRole("button", { name: "Listen" }).click(); await p.waitForURL(/\/review\//, { timeout: 30_000 }); await settle(p);
    await p.addStyleTag({ content: CSS });
    await threads(p, { client: true });
    const sel = await p.locator("li[data-comment-id]").first().evaluate((li) => { const s = li.closest("section"); s.id ||= "mk-comments"; return "#" + s.id; });
    return { ctx, p, full: false, clip: sel };
  });
}

for (const f of frames) {
  if (only && !f.name.includes(only)) continue;
  const { ctx, p, full, clip } = await f.fn();
  if (clip) await p.locator(clip).screenshot({ path: `${dir}/${f.name}.png` });
  else await p.screenshot({ path: `${dir}/${f.name}.png`, fullPage: full });
  console.log("frame", f.name);
  await ctx.close();
}
await browser.close();
