// #538 mockups: the real pages (local stack, seeded by seed.spec.ts, walked by walk.mjs, link re-made after the revoke
// step) with injected markup in the design tokens. Usage: node mock.mjs <out-dir> [filter]. Copy is a proposal, in our
// own words. Paths are absolute to the cloud session that made them (/tmp/s538/, /home/user/mixdown/).
import { chromium, devices } from "/home/user/mixdown/node_modules/playwright/index.mjs";
import { readFileSync, mkdirSync } from "node:fs";
import { CSS, ICON } from "/home/user/mixdown/docs/specs/528-delivery/scripts/common.mjs";
const B = "http://localhost:3000", O = "/tmp/s538/";
const P = JSON.parse(readFileSync(O + "paths.json"));
const ST = { studio: O + "state.json", client: O + "client-state.json" };
const dir = process.argv[2] ?? "/tmp/s538/mk"; mkdirSync(dir, { recursive: true });
const only = process.argv[3];
const PHONE = devices["iPhone 13"];
const browser = await chromium.launch();

const EXTRA = `
.mk-input{display:flex;align-items:center;height:38px;padding:0 12px;border-radius:6px;border:1px solid var(--line-strong);background:var(--surface);font-size:14px;color:var(--foreground);min-width:0}
.mk-input.ph{color:var(--faint)}
.mk-input.mono{font-family:var(--font-jetbrains-mono),ui-monospace,monospace;font-size:13px}
.mk-input.err{border-color:var(--danger)}
.mk-area{min-height:64px;padding:10px 12px;border-radius:6px;border:1px solid var(--line-strong);background:var(--surface);font-size:14px;color:var(--foreground)}
.mk-cap{font-family:var(--font-jetbrains-mono),ui-monospace,monospace;font-size:12px;color:var(--subtle);text-transform:uppercase}
.mk-line{border-top:1px solid var(--line);margin:0 -20px}
.mk-set{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:40px}
.mk-set .v{display:flex;align-items:center;gap:10px;min-width:0;font-size:14px;color:var(--muted)}
.mk-set .k{font-size:14px;font-weight:500;white-space:nowrap}
.mk-chips{display:flex;flex-wrap:wrap;gap:6px}
.mk-d{width:560px;max-width:calc(100% - 2rem);margin:auto}
.mk-dlg{display:flex;flex-direction:column;gap:14px}
.mk-sticky{position:sticky;bottom:-20px;background:var(--surface-raised);padding:12px 20px 20px;margin:0 -20px -20px;border-top:1px solid var(--line)}
.mk-eye{font-size:13px;color:var(--muted);text-decoration:underline;text-decoration-color:var(--line-active);text-underline-offset:4px}
.mk-sec{display:flex;flex-direction:column;gap:6px}
`;

async function open({ who, url, phone, theme, tall }) {
  const ctx = await browser.newContext({ ...(phone ? { ...PHONE, viewport: { width: 390, height: tall ? 1100 : 664 }, deviceScaleFactor: 2 } : { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 }), storageState: who ? ST[who] : undefined });
  await ctx.addCookies([{ name: "mixdown-theme", value: theme, url: B }]);
  const p = await ctx.newPage();
  await p.goto(B + url, { waitUntil: "networkidle" });
  await p.addStyleTag({ content: CSS + EXTRA });
  await p.waitForTimeout(900);
  return { ctx, p };
}
const frames = [];
const frame = (name, opts, fn) => frames.push({ name, ...opts, fn });

// Opens the real Share dialog element and replaces what's in it.
async function dialog(p, html, { dot = true } = {}) {
  await p.evaluate(({ html, dot, ICON }) => {
    const d = [...document.querySelectorAll("dialog")].find((x) => x.textContent.includes("Share with your client"));
    d.querySelector(":scope > div").innerHTML = html;
    d.showModal();
    d.querySelectorAll("input,textarea,button").forEach((e) => e.blur());
    document.activeElement?.blur();
    const btn = [...document.querySelectorAll("button")].find((b) => /^Share/.test(b.getAttribute("aria-label") ?? ""));
    if (btn && !dot) btn.innerHTML = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M8 10V2m0 0L5 5m3-3 3 3M3 8v5.5h10V8"/></svg> Share`;
  }, { html, dot, ICON });
}

const URL_ = "https://mixdown.audio/s/Su3av0e6SyIYH7iHlcIfocx92UnTFf_a";
const MSG = "Hi J.M., Low Tide has the louder vocal you asked for. One review for the band, please, by Friday.";
const seg = (yes) => `<span class="mk-seg"><span class="${yes === true ? "on" : ""}">Yes</span><span class="${yes === false ? "on" : ""}">No</span></span>`;
const sw = (on, dis) => `<span class="mk-row" style="gap:8px"><span class="mk-sw ${on ? "on" : ""} ${dis ? "dis" : ""}"></span><span class="mk-sub">${on ? "On" : "Off"}</span></span>`;
const head = (title, sub) => `<div class="mk-col" style="gap:2px"><h2 class="mk-h2">${title}</h2>${sub ? `<p class="mk-sub">${sub}</p>` : ""}</div>`;
const beforeRelease = (paid) => `
  <div class="mk-sec"><span class="mk-cap">What clients get before release</span>
    <div class="mk-set"><span class="k">Get paid before files go out?</span>${seg(paid)}</div>
    ${paid === false ? `<p class="mk-note">Clients hear full quality. Want to keep the masters back until release? <u>Use a lower-quality preview instead</u></p>` : ""}
    <div class="mk-set"><span class="k">Downloads before release</span>${sw(false)}</div>
  </div>`;

// ================= Option A: set it up, then share (two views) =================
const aSetup = ({ first, filled, closedWarn }) => `<div class="mk-dlg">
  ${head(first ? "Share Paper Lanterns" : "Link settings", first ? "Set it up, then copy the link and send it to J.M. yourself. One link covers every track, including ones you add later." : "Changes apply to the link you already sent.")}
  <div class="mk-line"></div>
  ${beforeRelease(first ? null : false)}
  <div class="mk-line"></div>
  <div class="mk-sec" style="gap:10px"><span class="mk-cap">This link</span>
    <div class="mk-col" style="gap:4px"><span class="k mk-h3">Password <span class="mk-sub" style="font-weight:400">(optional)</span></span>
      ${filled ? `<div class="mk-set"><span class="v"><span class="mk-tag s">${ICON.lock}&nbsp;On</span> set Dec 9</span><span class="mk-row" style="gap:14px"><span class="mk-a">Change</span><span class="mk-a d">Remove</span></span></div>
        <p class="mk-xs">You can't see it again. Changing it asks everyone already in to type the new one.</p>`
      : `<div class="mk-input ph">No password</div><p class="mk-xs">Clients type it once in each browser. Use a phrase: a common word can be guessed.</p>`}
    </div>
    <div class="mk-col" style="gap:4px"><span class="mk-h3">Closes <span class="mk-sub" style="font-weight:400">(optional)</span></span>
      <div class="mk-row" style="gap:10px"><div class="mk-input ${filled ? "" : "ph"}" style="width:200px">${filled ? "Sun, Dec 20, 2026" : "dd / mm / yyyy"}</div>${filled ? `<span class="mk-a">Clear</span>` : ""}</div>
      <p class="mk-xs">${filled ? "Closes at the end of that day, your time. After it, nobody can open the link; you can move the date to reopen it." : "Leave empty to keep it open until you revoke it."}</p>
      ${closedWarn ? `<div class="mk-warn">${ICON.warn}<span>Released files close with the link: J.M. can't download them after Dec 20.</span></div>` : ""}
    </div>
    <div class="mk-col" style="gap:4px"><span class="mk-h3">Message to J.M. <span class="mk-sub" style="font-weight:400">(optional)</span></span>
      <div class="mk-area" style="${filled ? "" : "color:var(--faint)"}">${filled ? MSG : "Who should send the review, what to listen for…"}</div>
      <p class="mk-xs">At the top of the review page.</p>
    </div>
    <div class="mk-set"><span class="mk-col"><span class="k">Comments</span><span class="mk-xs">On the waveform. Off: approvals and notes only.</span></span>${sw(true)}</div>
  </div>
  <div class="mk-sticky mk-row" style="gap:12px;justify-content:space-between;flex-wrap:wrap">
    <span class="mk-xs">${first ? "Answer “Get paid” to create the link." : ""}</span>
    <span class="mk-row" style="gap:10px;margin-left:auto"><span class="mk-btn">${first ? "Cancel" : "Back"}</span><span class="mk-btn p ${first ? "dis" : ""}">${first ? "Create link" : "Save"}</span></span>
  </div></div>`;

const aReady = `<div class="mk-dlg">
  ${head("Your link is ready", "Send it to J.M. in your own email or chat. Mixdown doesn't send it.")}
  <div class="mk-row" style="gap:10px"><div class="mk-input mono mk-ellip" style="flex:1">${URL_}</div><span class="mk-btn p">Copy link</span></div>
  <div class="mk-col" style="gap:8px">
    <div class="mk-chips"><span class="mk-tag">Full quality</span><span class="mk-tag">No downloads</span><span class="mk-tag s">${ICON.lock}&nbsp;Password on</span><span class="mk-tag">Open until Dec 20</span><span class="mk-tag">Comments on</span><span class="mk-tag">Message added</span></div>
    <span class="mk-a" style="width:fit-content">Change settings</span>
  </div>
  <p class="mk-xs">Send the password separately, or tell J.M. by phone. It never goes in a Mixdown email.</p>
  <div class="mk-line"></div>
  <div class="mk-row" style="justify-content:space-between"><span class="mk-a d">Revoke link…</span><span class="mk-btn">Done</span></div></div>`;

frame("A1-setup-first", { who: "studio", url: P.album, phones: true }, (p) => dialog(p, aSetup({ first: true }), { dot: false }));
frame("A2-link-ready", { who: "studio", url: P.album, phones: true }, (p) => dialog(p, aReady));
frame("A3-settings", { who: "studio", url: P.album, phones: false }, (p) => dialog(p, aSetup({ first: false, filled: true, closedWarn: true })));

// ================= Option B: one view; the link on top, every setting a one-line row =================
const row = (k, v, act, extra = "") => `<div class="mk-set"><span class="k">${k}</span><span class="v">${v}${act}</span></div>${extra}`;
const bView = ({ live, closed, pwOpen }) => `<div class="mk-dlg">
  ${head("Share with your client", "One link for every track in Paper Lanterns, including tracks you add later.")}
  ${live ? `<div class="mk-col" style="gap:6px">
      <div class="mk-row" style="gap:10px"><div class="mk-input mono mk-ellip" style="flex:1;${closed ? "color:var(--faint)" : ""}">${URL_}</div><span class="mk-btn ${closed ? "" : "p"}">Copy link</span></div>
      ${closed ? `<p class="mk-warn">${ICON.warn}<span><b style="font-weight:500;color:var(--foreground)">Closed on Tue, Dec 8.</b> J.M. sees “This link closed on Dec 8”. Set a later date or clear it to reopen the same link.</span></p>`
      : `<p class="mk-xs">Send it to J.M. in your own email or chat. Mixdown doesn't send it.</p>`}
    </div>`
    : `<div class="mk-row" style="gap:12px;justify-content:space-between;border:1px dashed var(--line-strong);border-radius:8px;padding:10px 12px;height:58px"><span class="mk-sub">No link yet. Answer “Get paid” below, set anything else you want, then create it.</span><span class="mk-btn p dis">Create link</span></div>`}
  <div class="mk-line"></div>
  ${beforeRelease(live ? false : null)}
  <div class="mk-line"></div>
  <div class="mk-sec" style="gap:2px"><span class="mk-cap" style="margin-bottom:4px">This link</span>
    ${pwOpen ? `<div class="mk-col" style="gap:6px;padding:6px 0 8px"><span class="k mk-h3">Password</span>
        <div class="mk-row" style="gap:10px"><div class="mk-input" style="flex:1">paper-lanterns-tuesday</div><span class="mk-eye">Hide</span></div>
        <p class="mk-xs">6 to 64 characters, case-sensitive. Clients type it once in each browser. Use a phrase: a common word can be guessed.</p>
        <div class="mk-row" style="gap:10px"><span class="mk-btn">Set password</span><span class="mk-a">Cancel</span></div></div>`
      : row("Password", live && !closed ? `<span class="mk-tag s">${ICON.lock}&nbsp;On</span>` : `<span>None</span>`, live && !closed ? `<span class="mk-a">Change</span><span class="mk-a d">Remove</span>` : `<span class="mk-a">Add</span>`)}
    ${row("Closes", closed ? `<span style="color:var(--accent-text)">Closed Tue, Dec 8</span>` : live ? `<span>End of Sun, Dec 20</span>` : `<span>Never</span>`, closed || live ? `<span class="mk-a">Change</span><span class="mk-a">Clear</span>` : `<span class="mk-a">Set a date</span>`)}
    ${row("Message to J.M.", live ? `<span class="mk-ellip" style="max-width:220px">${MSG}</span>` : `<span>None</span>`, live ? `<span class="mk-a">Edit</span>` : `<span class="mk-a">Add</span>`)}
    ${row("Comments", "", sw(true))}
    ${live ? row("Client emails", `<span>None yet</span>`, "") : ""}
  </div>
  <div class="mk-line"></div>
  <div class="mk-row" style="justify-content:space-between">${live ? `<span class="mk-a d">Revoke link…</span>` : "<span></span>"}<span class="mk-btn">${live ? "Done" : "Cancel"}</span></div></div>`;

frame("B1-first", { who: "studio", url: P.album, phones: true }, (p) => dialog(p, bView({ live: false }), { dot: false }));
frame("B2-live", { who: "studio", url: P.album, phones: true }, (p) => dialog(p, bView({ live: true })));
frame("B3-password-open", { who: "studio", url: P.album, phones: true, phoneOnly: false }, (p) => dialog(p, bView({ live: true, pwOpen: true })));
frame("B4-closed", { who: "studio", url: P.album, phones: false }, (p) => dialog(p, bView({ live: true, closed: true }), { dot: false }));

// ================= Client pages (one treatment each) =================
const landing = (inner) => async (p) => {
  await p.evaluate((inner) => { const m = document.querySelector("main"); m.innerHTML = inner; }, inner);
};
const H = (t) => `<h1 class="text-title font-semibold" style="text-wrap:balance">${t}</h1>`;
const terms = `<p class="mk-xs" style="margin-top:4px">By listening you agree to the <u>beta terms and privacy notice</u>.</p>`;
const pwBlock = (state) => `<div class="mk-col" style="gap:8px;width:100%;max-width:320px;text-align:left">
  <span class="mk-h3">Password</span>
  <div class="mk-input ${state === "wrong" ? "err" : ""} ${state === "empty" ? "ph" : ""}">${state === "empty" ? "" : "••••••••••"}</div>
  ${state === "wrong" ? `<p class="mk-err">That isn't the password. Check it with Northside Studio.</p>` : ""}
  ${state === "wait" ? `<p class="mk-err">Too many wrong passwords on this link. Try again in 12 minutes.</p>` : ""}
  <span class="mk-btn p ${state === "wait" ? "dis" : ""}" style="height:44px;margin-top:4px">Listen</span></div>`;
frame("C1-landing-password", { who: null, url: P.link, phones: true }, landing(`${H("Northside Studio shared mixes with you")}<p class="text-muted">They added a password. Type the one they gave you.</p>${pwBlock("empty")}${terms}`));
frame("C2-landing-wrong", { who: null, url: P.link, phones: true }, landing(`${H("Northside Studio shared mixes with you")}<p class="text-muted">They added a password. Type the one they gave you.</p>${pwBlock("wrong")}${terms}`));
frame("C3-landing-wait", { who: null, url: P.link, phones: false }, landing(`${H("Northside Studio shared mixes with you")}<p class="text-muted">They added a password. Type the one they gave you.</p>${pwBlock("wait")}${terms}`));
frame("C4-password-changed", { who: "client", url: P.link, phones: true }, landing(`${H("Northside Studio changed the password")}<p class="text-muted">Type the new one to get back to Paper Lanterns. Your comments and review are still there.</p>${pwBlock("empty").replace(">Listen<", ">Open<")}`));
frame("C5-closed", { who: "client", url: P.link, phones: true }, landing(`${H("This link closed on Dec 8")}<p class="text-muted">Northside Studio set it to close then. Ask them to reopen it if you still need it.</p>`));
frame("C6-returning", { who: "client", url: P.link, phones: true }, landing(`${H("Welcome back to Paper Lanterns")}<p class="text-muted">From Northside Studio · open until Dec 20</p><span class="mk-btn p" style="height:44px;padding:0 24px">Open</span>`));
frame("C7-review-open-until", { who: "client", url: P.review ?? "/review/" + P.album.split("/").pop(), phones: true }, async (p) => {
  await p.evaluate(() => {
    const meta = [...document.querySelectorAll("main p, main div")].find((e) => /3 tracks/.test(e.textContent) && e.getBoundingClientRect().height < 40);
    const link = [...meta.querySelectorAll("a")].find((a) => /Approval record/.test(a.textContent));
    const s = document.createElement("span"); s.innerHTML = `Open until Dec 20 · `; s.style.color = "var(--foreground)";
    link.before(s);
  });
});
frame("C8-revoked-review", { who: "client", url: "/review/" + P.album.split("/").pop(), phones: false }, async (p) => {
  await p.evaluate(() => { const m = document.querySelector("main"); m.innerHTML = `<h1 class="text-title font-semibold">This page isn\'t available</h1><p class="text-muted">The link may have been revoked or closed. Open the share link you were sent again, or ask for a new one.</p>`; });
});
frame("S1-own-link", { who: "studio", url: P.link, phones: false }, landing(`${H("This is your share link")}<p class="text-muted">J.M. first sees a short page with your studio name${""} and a Listen button, then the review page.</p><span class="mk-btn p" style="height:44px;padding:0 24px">Preview as client</span><span class="mk-a">Back to project</span>`));

for (const f of frames) {
  if (only && !f.name.includes(only)) continue;
  const variants = [[false, "dark"], [false, "light"], ...(f.phones ? [[true, "dark"], [true, "light"]] : [])];
  for (const [phone, theme] of variants) {
    const { ctx, p } = await open({ who: f.who, url: f.url, phone, theme, tall: /^[AB]/.test(f.name) });
    await f.fn(p);
    await p.waitForTimeout(300);
    await p.screenshot({ path: `${dir}/${f.name}-${phone ? "phone" : "desktop"}-${theme}.png`, fullPage: false });
    await ctx.close();
  }
  console.log("frame", f.name);
}
await browser.close();
