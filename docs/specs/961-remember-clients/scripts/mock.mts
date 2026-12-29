// #961 mockups: the real pages on the local stack, with the new parts drawn by changing their markup. Nothing here ships.
// Seed first with docs/specs/957-returning-client/scripts/seed.spec.ts (its first project is enough). Run: node mock.mts [filter]
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
const require = createRequire(new URL("../../../../apps/web/x.js", import.meta.url));
const { chromium, devices } = require("@playwright/test");
const P = JSON.parse(readFileSync("/tmp/wt/paths.json", "utf8")).one;
const B = "http://localhost:3000";
const OUT = "/tmp/wt/out/";
mkdirSync(OUT, { recursive: true });
const only = process.argv[2] ? new RegExp(process.argv[2]) : null;

function base() {
  const st = document.createElement("style");
  st.textContent = "nextjs-portal{display:none!important}";
  document.head.append(st);
  const phone = innerWidth < 640;
  const w = window as any;
  w.phone = phone;
  w.btn = (t: string, primary = false, wide = false) =>
    `<button class="inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-control px-4 text-sm font-medium ${phone ? "h-11" : "h-control"} ${wide || phone ? "w-full" : ""} ${primary ? "bg-primary text-on-primary" : "bg-surface text-foreground ring-1 ring-line-strong ring-inset"}">${t}</button>`;
  w.link = (t: string) => `<a class="text-foreground underline decoration-line-active underline-offset-4">${t}</a>`;
  w.input = (v: string, cls = "") =>
    `<input value="${v}" class="${phone ? "h-11" : "h-control"} w-full rounded-control border border-line-active bg-surface px-3 text-foreground ${cls}">`;
  w.codeInput = (v: string) => w.input(v, "font-mono tracking-[.2em]");
}

// --- The link's landing page -----------------------------------------------------------------------------------------
function landing(kind: string) {
  const w = window as any;
  const main = document.querySelector("main")!;
  const line = (html: string) => `<p class="text-sm text-muted">${html}</p>`;
  const terms = main.querySelector("p.text-xs")!.outerHTML;
  if (kind === "new") {
    main.querySelector("p.text-xs")!.insertAdjacentHTML("beforebegin", line(`Been here on another device? ${w.link("Sign in")}`));
    return;
  }
  const form = (inner: string) => `<div class="flex w-full max-w-80 flex-col gap-3 text-left">${inner}</div>`;
  if (kind === "email")
    main.innerHTML = `<h1 class="text-title font-semibold text-balance">Sign in to Mixdown</h1><p class="text-muted text-balance">We'll email you a code. There's no password.</p>` +
      form(`<div class="flex flex-col gap-1.5"><label class="text-sm font-medium">Your email</label>${w.input("jm@example.test")}</div>${w.btn("Email me a code", true, true)}`) + line(w.link("Listen without signing in")) + terms;
  if (kind === "code")
    main.innerHTML = `<h1 class="text-title font-semibold text-balance">Type the code we sent</h1><p class="text-muted text-balance">It went to <span class="font-medium text-foreground">jm@example.test</span> and works for an hour.</p>` +
      form(`<div class="flex flex-col gap-1.5"><label class="text-sm font-medium">Code</label>${w.codeInput("4827 1093")}</div>${w.btn("Sign in", true, true)}`) + line(`No email? Check spam, or ${w.link("send a new code")}. ${w.link("Change address")}`) + terms;
  if (kind === "signed") {
    main.querySelector("p.text-muted")!.innerHTML = `Signed in as <span class="font-medium text-foreground">jm@example.test</span>.`;
  }
}

/** The signed-in client's name at the end of the header, with its menu open or not. */
function header({ open }: { open: boolean }) {
  const h = document.querySelector("header")!;
  const right = h.lastElementChild as HTMLElement;
  const box = document.createElement("div");
  box.className = "relative flex items-center gap-3";
  right.replaceWith(box);
  box.append(right);
  box.insertAdjacentHTML("beforeend", `<button class="inline-flex h-8 items-center gap-1.5 rounded-control px-2.5 text-sm font-medium ring-1 ring-line-strong ring-inset ${open ? "bg-surface-raised" : ""}">J.M. <span class="text-xs text-subtle">▾</span></button>`);
  if (open)
    box.insertAdjacentHTML("beforeend", `<div class="absolute right-0 top-full z-40 mt-1.5 rounded-card bg-surface-raised p-1.5 text-sm shadow-popover ring-1 ring-line-strong" style="width:240px"><div class="px-2.5 py-2"><p class="font-medium">J.M.</p><p class="text-xs text-subtle">jm@example.test</p></div><div class="border-t border-line pt-1.5"><p class="rounded-control px-2.5 py-2">Sign out on this device</p><p class="rounded-control px-2.5 py-2 text-danger-strong">Delete account…</p></div></div>`);
}

// --- The review page -------------------------------------------------------------------------------------------------
function nameField() {
  const w = window as any;
  const label = [...document.querySelectorAll("label")].find((l) => /Your name/.test(l.textContent!))!;
  label.parentElement!.insertAdjacentHTML("beforeend", `<p class="text-sm text-subtle">Commented on another device? ${w.link("Sign in")} and keep one name.</p>`);
}
function offer(step: string) {
  const w = window as any;
  const at = document.querySelector("section[aria-label='Email updates'],section[aria-label='Hear about the next version']")!;
  const row = (field: string, b: string, more: string) => `<div class="flex flex-col gap-2 sm:flex-row sm:items-center"><div class="w-full sm:w-80">${field}</div>${b}<span class="text-sm text-subtle">${more}</span></div>`;
  const card = (h: string, p: string, rest: string) => `<section class="flex flex-col gap-3 rounded-card border border-line bg-surface p-4"><div><h2 class="font-semibold">${h}</h2><p class="text-sm text-subtle">${p}</p></div>${rest}</section>`;
  const tick = `<label class="flex items-start gap-2 text-sm"><input type="checkbox" class="mt-0.5 size-4"> Also email me about new versions and when my files are ready</label>`;
  if (step === "line") at.innerHTML = `<p class="text-sm text-subtle">Coming back on another device, or want an email about new versions? ${w.link("Add your email")}</p>`;
  if (step === "ask")
    at.outerHTML = card("Coming back on another device?", "Confirm your email once, and your comments and reviews are yours on any phone or computer. No password, and you never need it to listen.",
      row(w.input("jm@example.test"), w.btn("Email me a code"), w.link("Not now")) + tick + `<p class="text-xs text-subtle">Northside Studio sees that your email is confirmed. It sees the address only if you ask for updates.</p>`);
  if (step === "code") at.outerHTML = card("Type the code we sent", `It went to jm@example.test and works for an hour.`, row(w.codeInput("4827 1093"), w.btn("Confirm email"), w.link("Send a new code")));
  if (step === "done") at.outerHTML = card("Your email is confirmed", "On another device, open the link and choose Sign in.", "");
}
function record() {
  const g = [...document.querySelectorAll("main span,main small")].filter((e) => !e.children.length && e.textContent!.trim() === "guest");
  // The newest review, and the second row of each track, were sent after the client confirmed. Older rows stay as they were.
  g.forEach((e, i) => { if (i === 0 || (i > 1 && i % 2 === 1)) e.textContent = "email confirmed"; });
  const foot = [...document.querySelectorAll("main p")].find((p) => /marks a name the reviewer typed/.test(p.textContent!))!;
  foot.innerHTML = foot.innerHTML.replace(/(The file hash)/, "“email confirmed” means the reviewer had signed in with a code sent to their email. $1");
}

const browser = await chromium.launch();
type Job = { n: string; as?: string; url: string; go?: (p: any) => Promise<void>; draw: [Function, unknown][]; end?: boolean; top?: boolean };
const review = `/review/${P.id}`;
if (!existsSync("/tmp/wt/sent.json")) {
  const c = await browser.newContext();
  const p = await c.newPage();
  await p.goto(B + P.link);
  await p.getByRole("button", { name: "Listen" }).click();
  await p.waitForURL(/review/);
  await p.getByRole("button", { name: "Approve all" }).click();
  await p.getByRole("button", { name: "Submit review" }).click();
  const d = p.getByRole("dialog");
  await d.getByLabel(/name/i).fill("J.M.");
  await d.getByRole("button", { name: /send/i }).click();
  await p.getByText("Review sent").first().waitFor();
  await c.storageState({ path: "/tmp/wt/sent.json" });
  await c.close();
}
const jobs: Job[] = [
  { n: "landing-new", url: P.link, draw: [[landing, "new"]] },
  { n: "landing-email", url: P.link, draw: [[landing, "email"]] },
  { n: "landing-code", url: P.link, draw: [[landing, "code"]] },
  { n: "landing-signed", url: P.link, draw: [[landing, "signed"], [header, { open: false }]] },
  { n: "landing-back", url: P.link, as: "client-one", draw: [[header, { open: false }]] },
  { n: "review-name", url: review, go: async (p) => { await p.getByRole("textbox", { name: "Comment" }).click(); }, draw: [[nameField, 0], [offer, "line"]], as: "guest-desktop" },
  { n: "offer-ask", url: review, as: "sent", draw: [[offer, "ask"]], end: true },
  { n: "offer-code", url: review, as: "sent", draw: [[offer, "code"]], end: true },
  { n: "offer-done", url: review, as: "sent", draw: [[offer, "done"], [header, { open: false }]], end: true },
  { n: "second-device", url: `${review}?track=${P.tracks[2].id}`, as: "client-one", draw: [[header, { open: true }], [offer, "line"]] },
  { n: "record", url: `/projects/${P.id}/record`, as: "state", draw: [[record, 0]], top: true },
];
const all = jobs.flatMap((j) => ["dark", "light"].flatMap((theme) => ["desktop", "phone"].map((size) => ({ ...j, theme, size, file: `${j.n}-${size}-${theme}` })))).filter((j) => !only || only.test(j.file));
await Promise.all([0, 1, 2, 3].map(async (k) => {
  for (const j of all.filter((_, i) => i % 4 === k)) {
    const ctx = await browser.newContext({ ...(j.as ? { storageState: `/tmp/wt/${j.as}.json` } : {}), ...(j.size === "phone" ? { ...devices["iPhone 13"], deviceScaleFactor: 2 } : { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 }) });
    await ctx.addCookies([{ name: "mixdown-theme", value: j.theme, domain: "localhost", path: "/" }]);
    const page = await ctx.newPage();
    await page.goto(B + j.url);
    await page.waitForLoadState("networkidle");
    await j.go?.(page);
    await page.waitForTimeout(300);
    await page.evaluate(base);
    for (const [f, a] of j.draw) await page.evaluate(f, a);
    // The account's address in the studio's own header is a test one; show initials only.
    await page.evaluate(() => { for (const e of document.querySelectorAll("header *")) if (!e.children.length && /dev.*@example\.test/.test(e.textContent!)) e.textContent = "rg@example.test"; });
    await page.evaluate(() => document.fonts.ready);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (over > 0) console.log("scrolls sideways", j.file, over);
    if (j.end) await page.evaluate(() => { const s = [...document.querySelectorAll("section")].find((x) => /another device|code we sent|email is confirmed/i.test(x.querySelector("h2")?.textContent ?? "")); s?.scrollIntoView({ block: "center" }); });
    else await page.evaluate(() => { const l = [...document.querySelectorAll("label")].find((x) => /Your name/.test(x.textContent!)); if (l) l.scrollIntoView({ block: "center" }); else scrollTo(0, 0); });
    await page.waitForTimeout(100);
    await page.screenshot({ path: `${OUT}${j.file}.png` });
    await ctx.close();
  }
}));
await browser.close();
console.log(all.length, "frames");
