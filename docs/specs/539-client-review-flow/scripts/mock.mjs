// #539 mockups: the real client pages (local stack, seeded by seed.spec.ts per variant) driven to a state, then changed
// with injected markup in the design tokens. Usage: node mock.mjs <out-dir> [filter]. Copy is a proposal, in our own
// words. Paths are absolute to the cloud session that made them (/tmp/s539/, /home/user/mixdown/). mock.mjs imports
// 528-delivery/scripts/common.mjs, which reads /tmp/claude-0/audit/paths.json when loaded: create it with {} first.
import { chromium, devices } from "/home/user/mixdown/node_modules/playwright/index.mjs";
import { readFileSync, mkdirSync } from "node:fs";
import { execSync } from "node:child_process";
import { CSS } from "/home/user/mixdown/docs/specs/528-delivery/scripts/common.mjs";
const B = "http://localhost:3000", O = "/tmp/s539/";
const dir = process.argv[2] ?? "/tmp/s539/mk"; mkdirSync(dir, { recursive: true });
const only = process.argv[3];
const PHONE = devices["iPhone 13"];
const browser = await chromium.launch();
const EXTRA = `
.mk-bar539{position:fixed;left:0;right:0;bottom:0;z-index:40;border-top:1px solid var(--line-strong);background:var(--surface-raised)}
.mk-bar539>div{max-width:1280px;margin:0 auto;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 24px}
@media (max-width:640px){.mk-bar539>div{padding:10px 16px}}
.mk-counts{display:flex;flex-wrap:wrap;gap:4px 10px;font-size:13px;color:var(--subtle)}
.mk-counts .s{color:var(--success);font-weight:500}.mk-counts .d{color:var(--danger);font-weight:500}
.mk-vrow{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 12px;border-radius:6px;background:var(--surface-sunken);padding:10px 12px}
.mk-vrow .t{font-size:14px;font-weight:500}
.mk-tv{display:inline-flex;align-items:center;height:22px;padding:0 7px;border-radius:6px;font-size:12px;font-weight:500}
.mk-area539{min-height:72px;padding:10px 12px;border-radius:6px;border:1px solid var(--line-strong);background:var(--surface);font-size:14px;color:var(--foreground)}
.mk-area539.err{border-color:var(--danger)}
.mk-area539.ph{color:var(--faint)}
.mk-in539{display:flex;align-items:center;height:38px;padding:0 12px;border-radius:6px;border:1px solid var(--line-strong);background:var(--surface);font-size:14px;color:var(--foreground)}
.mk-in539.ph{color:var(--faint)}
.mk-red{font-size:13px;color:var(--danger)}
.mk-dlg539{margin:auto;width:480px;max-width:calc(100% - 2rem);border:1px solid var(--line);border-radius:10px;background:var(--surface-raised);color:var(--foreground);padding:20px}
.mk-dlg539::backdrop{background:rgb(0 0 0 / .6)}
`;
const variants = (phones) => [[false, "dark"], [false, "light"], ...(phones ? [[true, "dark"], [true, "light"]] : [])];
async function open(phone, theme, state) {
  const ctx = await browser.newContext({ ...(phone ? { ...PHONE, viewport: { width: 390, height: 664 }, deviceScaleFactor: 2 } : { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 }), storageState: state });
  await ctx.addCookies([{ name: "mixdown-theme", value: theme, url: B }]);
  await ctx.addInitScript(() => { const s = document.createElement("style"); s.textContent = "nextjs-portal{display:none!important}"; document.addEventListener("DOMContentLoaded", () => document.head.append(s)); });
  return ctx;
}
const style = (p) => p.addStyleTag({ content: CSS + EXTRA });
const settle = (p) => p.waitForLoadState("networkidle").catch(() => {}).then(() => p.waitForTimeout(900));
const key = (phone, theme) => `${phone ? "phone" : "desktop"}-${theme}`;
// A fresh client: open the variant's link, Listen, land on the review page.
async function fresh(p, P) { await p.goto(B + P.link); await settle(p); await p.getByRole("button", { name: "Listen" }).click(); await p.waitForURL(/\/review\//, { timeout: 30_000 }); await settle(p); await style(p); }
async function picks(p) {
  await p.getByRole("group", { name: "Your review of Low Tide" }).getByRole("button", { name: "Approve" }).click();
  await p.getByRole("group", { name: "Your review of Paper Lanterns" }).getByRole("button", { name: "Request changes" }).click();
  await p.waitForTimeout(300);
}
async function sendReal(p) {
  await picks(p);
  const review = p.getByRole("region", { name: "Your review" });
  await review.getByLabel(/Note to the studio/).fill("Paper Lanterns: the intro pad is too loud against the guitar. Everything else is close.");
  await review.getByRole("button", { name: "Submit review" }).click();
  const dlg = p.getByRole("dialog"); await dlg.getByLabel(/name/i).fill("J.M.");
  await dlg.getByRole("button", { name: "Submit review" }).click();
  await p.getByText("Review sent to the studio").waitFor({ timeout: 20_000 }); await settle(p);
}
const frames = [];
const frame = (name, phones, fn) => frames.push({ name, phones, fn });

// Removes the extra asks a sent review stacks up today (finding: the email ask twice, three cards).
const tidySent = (p) => p.evaluate(() => {
  document.querySelector('[role="alert"], .bg-success-surface')?.closest("div")?.remove();
  [...document.querySelectorAll("section")].filter((s) => /Want to add something|Hear about the next version/.test(s.getAttribute("aria-label") + s.textContent)).forEach((s) => s.remove());
  [...document.querySelectorAll("p,div")].filter((e) => /^Want an email when there/.test(e.textContent.trim()) && e.textContent.length < 120).forEach((e) => e.remove());
  [...document.querySelectorAll("*")].filter((e) => e.children.length === 0 && /^Review sent to the studio/.test(e.textContent.trim())).forEach((e) => (e.closest("[class*=success]") ?? e).remove());
});

// ================= A · keep the page, one review card that stays =================
const sentCard = (heading, sub) => `
<section class="mk-card" style="padding:16px;display:flex;flex-direction:column;gap:12px">
  <div class="mk-row" style="justify-content:space-between;gap:12px;flex-wrap:wrap">
    <div class="mk-col" style="gap:2px"><h2 class="mk-h2">${heading}</h2><p class="mk-sub">${sub}</p></div>
    <span class="mk-btn">Change your review</span>
  </div>
  <div class="mk-row" style="gap:6px;flex-wrap:wrap"><span class="mk-tag s">Low Tide · Approved</span><span class="mk-tag d">Paper Lanterns · Changes</span><span class="mk-tag">Glasshouse · not reviewed</span></div>
  <p class="mk-note">“Paper Lanterns: the intro pad is too loud against the guitar. Everything else is close.”</p>
  <div class="mk-rule" style="margin:2px -16px"></div>
  <div class="mk-col" style="gap:8px"><span class="mk-h3">Hear when the next version is up?</span>
    <div class="mk-row" style="gap:8px;flex-wrap:wrap"><div class="mk-in539 ph" style="flex:1;min-width:180px">you@example.com</div><span class="mk-btn">Email me</span></div>
    <p class="mk-xs">Northside Studio sees this address. One email per new version, and one when your files are ready.</p></div>
</section>`;
async function aSent(p, heading, sub) {
  await tidySent(p);
  await p.evaluate(({ html }) => {
    const sheet = document.querySelector('table[aria-label="Tracks"]').closest("div.rounded-card, section, div");
    const wrap = document.createElement("div"); wrap.innerHTML = html;
    sheet.after(wrap.firstElementChild);
    // The composer that Submit opened stays shut (finding 5).
    const f = document.querySelector('form[aria-label="New comment"]');
    f?.querySelectorAll("button").forEach((b) => { if (b.textContent.trim() === "Cancel") b.click(); });
  }, { html: sentCard(heading, sub) });
  await p.waitForTimeout(300);
}
frame("A1-sent", true, async (p, P, phone) => {
  await fresh(p, P); await sendReal(p);
  await aSent(p, "Review sent", "Thu, Dec 10 at 3:44 AM · as J.M. Northside Studio has it.");
  await p.locator("section.mk-card").last().evaluate((e, phone) => e.scrollIntoView({ block: phone ? "start" : "center" }), phone);
  if (phone) await p.evaluate(() => scrollBy(0, -260));
});
frame("A2-back-later", true, async (p, P, phone) => {
  await fresh(p, P); await sendReal(p);
  await p.reload(); await settle(p); await style(p);
  // Today the page asks again as if nothing was sent; A shows the same card, from the record.
  await p.evaluate(() => { document.querySelector('section[aria-label="Your review"]')?.remove(); });
  await aSent(p, "Your review", "Sent Thu, Dec 10 at 3:44 AM · as J.M.");
  await p.evaluate(() => {
    // The sheet shows status, as after sending (the toggles come back with Change your review).
    document.querySelectorAll('table[aria-label="Tracks"] [role="group"]').forEach((g) => { const t = g.getAttribute("aria-label").replace("Your review of ", ""); g.outerHTML = t === "Paper Lanterns" ? '<span class="mk-tag d">Changes requested</span>' : '<span class="mk-tag">In review</span>'; });
    document.querySelectorAll('table[aria-label="Tracks"] th').forEach((th) => { if (/your review/i.test(th.textContent)) th.textContent = "STATUS"; });
    [...document.querySelectorAll("button,a")].filter((b) => b.textContent.trim() === "Approve all").forEach((b) => b.remove());
    [...document.querySelectorAll('table[aria-label="Tracks"] *')].filter((e) => e.children.length === 0 && e.textContent.trim() === "You approved this mix").forEach((e) => { e.outerHTML = '<span class="mk-tag s">Approved</span>'; });
  });
  await p.locator("section.mk-card").last().evaluate((e) => e.scrollIntoView({ block: "center" }));
  if (phone) await p.evaluate(() => scrollBy(0, -120));
});
frame("A3-posted", true, async (p, P, phone) => {
  await fresh(p, P);
  await p.getByRole("button", { name: /^Play / }).first().click().catch(() => {});
  const box = p.getByLabel("Comment", { exact: true }); await box.click();
  await box.fill("The vocal sits better now, but the snare gets lost in the chorus here.");
  await p.getByRole("form", { name: "New comment" }).getByLabel("Your name").fill("J.M.");
  await p.getByRole("button", { name: "Post comment" }).click();
  await p.getByText("The vocal sits better now").first().waitFor({ timeout: 20_000 }); await settle(p);
  await p.evaluate((phone) => {
    const f = document.querySelector('form[aria-label="New comment"]');
    const n = document.createElement("p"); n.className = "mk-xs";
    n.innerHTML = phone ? `<span style="color:var(--success)">Posted at <span class="mk-mono">0:02</span>.</span> It's in <u style="color:var(--muted);text-underline-offset:3px">Comments ↓</u>, under the review.` : `<span style="color:var(--success)">Posted at <span class="mk-mono">0:02</span>.</span>`;
    f.after(n);
  }, phone);
  await p.locator('form[aria-label="New comment"]').evaluate((e) => e.scrollIntoView({ block: "center" }));
});

// ================= B · review where you listen, send from a bar =================
const bar = (left, btn, dis) => `<div class="mk-bar539"><div>${left}<span class="mk-btn p ${dis ? "dis" : ""}">${btn}</span></div></div>`;
const counts = (a, r, n) => `<div class="mk-col" style="gap:1px"><span class="mk-h3">Your review</span><span class="mk-counts">${a ? `<span class="s">${a} approve</span>` : ""}${r ? `<span class="d">${r} request changes</span>` : ""}<span>${n} to go</span></span></div>`;
// Moves the open track's real toggle into the player card, and turns the sheet's toggles into what was picked.
async function bLayout(p, { open = "Low Tide", vnum = "v2", picked = {}, row } = {}) {
  await p.evaluate(({ open, vnum, picked, row }) => {
    const card = document.querySelector('section[aria-label="Mix"]');
    const form = card.querySelector('form[aria-label="New comment"]');
    const g = document.querySelector(`[role="group"][aria-label="Your review of ${open}"]`);
    const r = document.createElement("div"); r.className = "mk-vrow";
    r.innerHTML = `<span class="t">Your review of ${open} <span class="mk-mono" style="font-weight:400;color:var(--subtle)">${vnum}</span><span class="mk-xs" style="display:block;font-weight:400">${row ?? "Approve it as it is, or ask for changes and say why in a comment."}</span></span>`;
    if (g) r.append(g.cloneNode(true));
    form.before(r);
    document.querySelectorAll('table[aria-label="Tracks"] [role="group"]').forEach((x) => {
      const t = x.getAttribute("aria-label").replace("Your review of ", "");
      x.outerHTML = picked[t] === "a" ? '<span class="mk-tag s">Approve</span>' : picked[t] === "r" ? '<span class="mk-tag d">Request changes</span>' : '<span class="mk-xs">Not reviewed</span>';
    });
    document.querySelectorAll('table[aria-label="Tracks"] tr[aria-label^="Why changes"]').forEach((x) => x.remove());
    document.querySelector('section[aria-label="Your review"]')?.remove();
    [...document.querySelectorAll("button,a")].filter((b) => b.textContent.trim() === "Approve all").forEach((b) => b.remove());
    document.querySelector("main").style.paddingBottom = "72px";
  }, { open, vnum, picked, row });
}
const addBar = (p, html) => p.evaluate((html) => { const d = document.createElement("div"); d.innerHTML = html; document.body.append(d.firstElementChild); }, html);
frame("B1-first", true, async (p, P, phone) => {
  await fresh(p, P);
  await bLayout(p);
  await addBar(p, bar(counts(0, 0, 3), "Submit review", true));
  if (phone) await p.locator(".mk-vrow").evaluate((e) => e.scrollIntoView({ block: "center" }));
});
frame("B2-marked", true, async (p, P, phone) => {
  await fresh(p, P); await picks(p);
  await bLayout(p, { picked: { "Low Tide": "a", "Paper Lanterns": "r" } });
  await addBar(p, bar(counts(1, 1, 1), "Submit review"));
  await p.locator('table[aria-label="Tracks"]').evaluate((e, phone) => e.scrollIntoView({ block: phone ? "center" : "end" }), phone);
});
const dialogHtml = (err) => `
<div class="mk-col" style="gap:14px">
  <div class="mk-col" style="gap:4px"><h2 class="mk-h2">Send your review?</h2><p class="mk-sub">Approve 1, request changes on 1. Glasshouse isn't reviewed.</p></div>
  <div class="mk-card" style="font-size:14px">
    <div class="mk-row" style="justify-content:space-between;padding:9px 12px;border-bottom:1px solid var(--line)"><span><span class="mk-mono mk-xs">01</span>&nbsp; <b style="font-weight:500">Low Tide</b> <span class="mk-mono mk-xs">v2</span></span><span class="mk-tag s">Approve</span></div>
    <div class="mk-col" style="padding:9px 12px;gap:4px"><div class="mk-row" style="justify-content:space-between"><span><span class="mk-mono mk-xs">02</span>&nbsp; <b style="font-weight:500">Paper Lanterns</b> <span class="mk-mono mk-xs">v1</span></span><span class="mk-tag d">Request changes</span></div>
      <span class="${err ? "mk-red" : "mk-xs"}">${err ? "Say what should change: in the note below, or in a comment on Paper Lanterns." : "Your note says what should change."}</span></div>
  </div>
  <div class="mk-col" style="gap:4px"><span class="mk-h3">Note to the studio <span class="mk-sub" style="font-weight:400">${err ? "for Paper Lanterns" : "(optional)"}</span></span>
    <div class="mk-area539 ${err ? "err ph" : ""}">${err ? "Anything about the project as a whole?" : "Paper Lanterns: the intro pad is too loud against the guitar. Everything else is close."}</div></div>
  <div class="mk-col" style="gap:4px"><span class="mk-h3">Your name</span><div class="mk-in539">J.M.</div><span class="mk-xs">The studio sees your name as you typed it; it isn't verified.</span></div>
  <div class="mk-row" style="justify-content:space-between"><span class="mk-a">Back</span><span class="mk-btn p">Send review</span></div>
</div>`;
async function bDialog(p, err) {
  await p.evaluate((html) => {
    const d = document.createElement("dialog");
    d.className = "mk-dlg539";
    d.innerHTML = html; document.body.append(d); d.showModal(); document.activeElement?.blur();
  }, dialogHtml(err));
}
frame("B3-send", true, async (p, P) => {
  await fresh(p, P); await picks(p);
  await bLayout(p, { picked: { "Low Tide": "a", "Paper Lanterns": "r" } });
  await addBar(p, bar(counts(1, 1, 1), "Submit review"));
  await bDialog(p, false);
});
frame("B3b-send-why", false, async (p, P) => {
  await fresh(p, P); await picks(p);
  await bLayout(p, { picked: { "Low Tide": "a", "Paper Lanterns": "r" } });
  await addBar(p, bar(counts(1, 1, 1), "Submit review"));
  await bDialog(p, true);
});
frame("B4-sent", true, async (p, P, phone) => {
  await fresh(p, P); await sendReal(p);
  await tidySent(p);
  await p.evaluate(() => {
    const f = document.querySelector('form[aria-label="New comment"]');
    f?.querySelectorAll("button").forEach((b) => { if (b.textContent.trim() === "Cancel") b.click(); });
  });
  await p.waitForTimeout(200);
  await p.evaluate(() => {
    const card = document.querySelector('section[aria-label="Mix"]');
    const form = card.querySelector('form[aria-label="New comment"]');
    const r = document.createElement("div"); r.className = "mk-vrow";
    r.innerHTML = `<span class="t">Your review of Low Tide <span class="mk-mono" style="font-weight:400;color:var(--subtle)">v2</span></span><span class="mk-row" style="gap:10px"><span class="mk-tag s">Approved</span><span class="mk-xs">sent Dec 10</span><span class="mk-a d" style="font-size:13px">Withdraw</span></span>`;
    form.before(r);
    document.querySelector("main").style.paddingBottom = "72px";
    // Withdraw lives on the player row in B; the sheet only shows status.
    [...document.querySelectorAll('table[aria-label="Tracks"] button, table[aria-label="Tracks"] a')].filter((b) => /Withdraw/.test(b.textContent)).forEach((b) => b.remove());
  });
  await addBar(p, bar(`<div class="mk-col" style="gap:1px"><span class="mk-h3" style="color:var(--success)">Review sent</span><span class="mk-counts">Thu, Dec 10 · as J.M. · Northside Studio has it</span></div>`, "Change"));
  await p.evaluate(() => { const b = [...document.querySelectorAll(".mk-bar539 .mk-btn")][0]; b.classList.remove("p"); });
  if (phone) await p.locator(".mk-vrow").evaluate((e) => e.scrollIntoView({ block: "center" }));
  else await p.locator('table[aria-label="Tracks"]').evaluate((e) => e.scrollIntoView({ block: "end" }));
});

// ================= Range comments (#139, ADR 0013 "Range comments"): one treatment =================
// Drags 0:42 -> 0:58 on the real waveform: the seek lands the draft at 0:42, then the shading and labels are injected.
async function rangeDraft(p, { endMs = 58000, label = "0:42–0:58", band = true } = {}) {
  const seek = p.locator('[data-testid="seek"]').first();
  const bb = await seek.boundingBox();
  await p.mouse.click(bb.x + bb.width * (42 / 150), bb.y + bb.height / 2);
  const box = p.getByLabel("Comment", { exact: true }); await box.click(); await p.waitForTimeout(400);
  await p.evaluate(({ endMs, label, band }) => {
    const pct = (ms) => `${(ms / 150000) * 100}%`;
    const seek = document.querySelector('[data-testid="seek"]');
    if (band) {
      const b = document.createElement("div");
      b.style.cssText = `position:absolute;top:0;bottom:0;left:${pct(42000)};width:calc(${pct(endMs)} - ${pct(42000)});background:var(--accent-surface);box-shadow:inset 1px 0 0 var(--accent-line),inset -1px 0 0 var(--accent-line);opacity:.85;z-index:5;pointer-events:none;mix-blend-mode:normal`;
      seek.append(b);
      const e = document.createElement("div");
      e.style.cssText = `position:absolute;top:0;bottom:0;left:${pct(endMs)};border-left:1px dashed var(--foreground);z-index:10`;
      seek.append(e);
    }
    const dl = document.querySelector('[data-testid="draft-pin"] span'); if (dl) dl.textContent = label;
    const pill = document.querySelector('span[data-testid="draft-time"] > span'); if (pill) pill.innerHTML = `<span class="sr-only">Comment at </span>${label}`;
  }, { endMs, label, band });
}
frame("R1-drag", true, async (p, P, phone) => {
  await fresh(p, P);
  await rangeDraft(p);
  await p.getByLabel("Comment", { exact: true }).fill("Vocals too loud through the whole chorus.");
  await p.getByRole("form", { name: "New comment" }).getByLabel("Your name").fill("J.M.").catch(() => {});
  await p.evaluate(() => document.activeElement?.blur());
  await p.locator('[data-testid="seek"]').first().evaluate((e, phone) => e.scrollIntoView({ block: phone ? "start" : "center" }), phone);
  if (phone) await p.evaluate(() => scrollBy(0, -40));
});
// Touch and keyboard also get "+ End at 0:58" (the playhead), tapped while playing; drag works on phones too (RG, 2026-12-10).
frame("R2-set-end", true, async (p, P, phone) => {
  await fresh(p, P);
  await rangeDraft(p, { band: false, label: "0:42" });
  await p.evaluate(() => {
    const pill = document.querySelector('span[data-testid="draft-time"]');
    const b = document.createElement("span");
    b.className = "mk-btn sm"; b.style.height = "22px"; b.style.fontSize = "12px";
    b.innerHTML = `+ End at <span class="mk-mono">&nbsp;0:58</span>`;
    pill.after(b);
    const h = document.createElement("span"); h.className = "mk-xs"; h.textContent = "Play to where it ends, then tap. Or post it as a point.";
    b.after(h);
    pill.parentElement.style.flexWrap = "wrap";
    document.querySelector('[data-testid="playhead"]').style.left = `${(58 / 150) * 100}%`;
    // The playhead has moved on to 0:58 while playing.
    const walk = document.createTreeWalker(document.querySelector('section[aria-label="Mix"]'), NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode()); ) if (/^0:4[01]$/.test(n.textContent.trim())) n.textContent = n.textContent.replace(/0:4[01]/, "0:58");
  });
  await p.evaluate(() => document.activeElement?.blur());
  await p.locator('[data-testid="seek"]').first().evaluate((e, phone) => e.scrollIntoView({ block: phone ? "start" : "center" }), phone);
  if (phone) await p.evaluate(() => scrollBy(0, -40));
});
// Posted: the list shows the range in mono; the rail keeps a thin bar from the pin to the end.
frame("R3-posted", true, async (p, P, phone) => {
  await fresh(p, P);
  const seek = p.locator('[data-testid="seek"]').first(); const bb = await seek.boundingBox();
  await p.mouse.click(bb.x + bb.width * (42 / 150), bb.y + bb.height / 2);
  const box = p.getByLabel("Comment", { exact: true }); await box.click();
  await box.fill("Vocals too loud through the whole chorus.");
  await p.getByRole("form", { name: "New comment" }).getByLabel("Your name").fill("J.M.");
  await p.getByRole("button", { name: "Post comment" }).click();
  await p.getByText("Vocals too loud through").first().waitFor({ timeout: 20_000 }); await settle(p);
  await p.evaluate(() => {
    const pct = (ms) => `${(ms / 150000) * 100}%`;
    const rail = document.querySelector('[data-testid="comment-rail"]');
    const r = document.createElement("div");
    r.style.cssText = `position:absolute;top:5px;height:3px;left:${pct(42000)};width:calc(${pct(58000)} - ${pct(42000)});border-radius:2px;background:var(--marker, var(--accent-line));opacity:.6`;
    rail.prepend(r);
    [...document.querySelectorAll("button")].filter((b) => /^Seek to 0:4\d/.test(b.getAttribute("aria-label") ?? "")).forEach((b) => { b.textContent = "0:42–0:58"; });
  });
  await p.evaluate(() => document.activeElement?.blur());
  if (phone) await p.getByText("Vocals too loud through").first().evaluate((e) => e.scrollIntoView({ block: "center" }));
  else await p.locator('[data-testid="seek"]').first().evaluate((e) => e.scrollIntoView({ block: "center" }));
});

for (const f of frames) {
  if (only && !f.name.includes(only)) continue;
  for (const [phone, theme] of variants(f.phones)) {
    const P = JSON.parse(readFileSync(O + `paths-${key(phone, theme)}.json`));
    // Every frame starts from a project nobody has reviewed or commented on (local stack only).
    execSync(`docker exec supabase_db_mixdown psql -U postgres -c "begin; delete from review_actions; delete from review_submissions; delete from comments; commit;"`, { stdio: "ignore" });
    const ctx = await open(phone, theme); const p = await ctx.newPage();
    await f.fn(p, P, phone);
    await p.waitForTimeout(400);
    await p.screenshot({ path: `${dir}/${f.name}-${key(phone, theme)}.png` });
    await ctx.close();
  }
  console.log("frame", f.name);
}
await browser.close();
