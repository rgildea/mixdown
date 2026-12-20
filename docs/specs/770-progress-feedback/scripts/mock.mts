// #770 mockups: the real pages (local stack, production build) with injected markup in the design tokens. Option A:
// moving feedback where the work started (dialog busy block, a navigation line under the header). Option B: a
// non-modal stack of task cards in the bottom-right corner. Not app code, not a test. Copy is a proposal, in our own
// words. Paths are absolute to the cloud session that made them (/tmp/s770/). Needs setup.mts run first
// (/tmp/s770/state.json, paths.json). Usage: node mock.mts <out-dir> [filter]
import { chromium, devices } from "/home/user/mixdown/node_modules/playwright/index.mjs";
import { readFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
const B = "http://localhost:3000", O = "/tmp/s770/";
const dir = process.argv[2] ?? O + "mk"; mkdirSync(dir, { recursive: true });
const only = process.argv[3];
const P = JSON.parse(readFileSync(O + "paths.json", "utf8"));
const STATE = O + "state.json";
const AUDIO = ["Song 1.wav", "Song 2.wav", "Song 3.wav"].map((f) => O + "audio/" + f);
const PHONE = devices["iPhone 13"];
const browser = await chromium.launch();
const CSS = `
nextjs-portal{display:none!important}
@keyframes mk-sweep{from{transform:translateX(-100%)}to{transform:translateX(340%)}}
.mk-bar{position:relative;height:4px;border-radius:2px;background:var(--line);overflow:hidden}
.mk-bar>i{position:absolute;inset:0 auto 0 0;background:var(--primary);border-radius:2px;transition:width .2s}
.mk-bar.sweep>i{width:30%;animation:mk-sweep 1.2s linear infinite}
.mk-busy{display:flex;flex-direction:column;gap:8px;padding-top:4px}
.mk-busy p{margin:0;font-size:14px;line-height:20px;color:var(--muted);display:flex;justify-content:space-between;gap:12px}
.mk-busy .n{font-family:var(--font-mono),ui-monospace,monospace;font-size:12px;color:var(--subtle)}
.mk-steps{display:flex;flex-direction:column;gap:4px;margin:0;padding:0;list-style:none;font-size:13px;color:var(--subtle)}
.mk-steps li{display:flex;gap:8px;align-items:center}.mk-steps .ok{color:var(--success)}.mk-steps .now{color:var(--foreground)}
.mk-nav{position:fixed;left:0;right:0;top:0;height:3px;z-index:99;overflow:hidden}
.mk-nav>i{position:absolute;inset:0 auto 0 0;width:30%;background:var(--primary);animation:mk-sweep 1.2s linear infinite}
.mk-stack{position:fixed;right:24px;bottom:24px;width:360px;display:flex;flex-direction:column;gap:8px;z-index:60}
.mk-toast{background:var(--surface-raised);border:1px solid var(--line-strong);border-radius:10px;box-shadow:var(--shadow-popover,0 8px 24px rgba(0,0,0,.35));padding:12px 14px;display:flex;flex-direction:column;gap:8px}
.mk-toast .top{display:flex;align-items:baseline;justify-content:space-between;gap:12px;font-size:14px}
.mk-toast .t{font-weight:500;color:var(--foreground);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mk-toast .x{color:var(--subtle);font-size:16px;line-height:1}
.mk-toast .l{font-size:13px;color:var(--muted);display:flex;justify-content:space-between;gap:8px}
.mk-toast .l .n{font-family:var(--font-mono),ui-monospace,monospace;font-size:12px;color:var(--subtle)}
.mk-toast a{color:var(--muted);text-decoration:underline;text-decoration-color:var(--line-active);text-underline-offset:4px;font-size:13px}
.mk-toast.ok .l{color:var(--success)}
.mk-more{align-self:flex-end;font-size:12px;color:var(--subtle)}
@media (max-width:640px){.mk-stack{left:16px;right:16px;bottom:16px;width:auto}}
.mk-dim{opacity:.6;pointer-events:none}
`;
async function open(phone: boolean, theme: string) {
  const ctx = await browser.newContext({ ...(phone ? { ...PHONE, viewport: { width: 390, height: 664 }, deviceScaleFactor: 2 } : { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 }), storageState: STATE, colorScheme: theme as "dark" | "light" });
  await ctx.addCookies([{ name: "mixdown-theme", value: theme, url: B }]);
  return ctx;
}
const settle = (p) => p.waitForLoadState("networkidle").catch(() => {}).then(() => p.waitForTimeout(900));
const key = (phone: boolean, theme: string) => `${phone ? "phone" : "desktop"}-${theme}`;
async function at(phone: boolean, theme: string, url: string) {
  const ctx = await open(phone, theme); const p = await ctx.newPage();
  await p.goto(B + url); await settle(p); await p.addStyleTag({ content: CSS });
  return { ctx, p };
}
/** Freezes every sweep at `t` seconds into its 1.2 s loop (frames for a GIF, and a fixed spot for stills). */
const freeze = (p, t: number) => p.evaluate((t) => { for (const el of document.querySelectorAll<HTMLElement>(".mk-bar.sweep>i,.mk-nav>i")) { el.style.animationPlayState = "paused"; el.style.animationDelay = `-${t}s`; } }, t);
async function gif(p, name: string, clip?: { x: number; y: number; width: number; height: number }) {
  const tmp = `${O}gif-${name}/`; mkdirSync(tmp, { recursive: true });
  for (let i = 0; i < 12; i++) { await freeze(p, i * 0.1); await p.screenshot({ path: `${tmp}${String(i).padStart(2, "0")}.png`, clip }); }
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-framerate", "10", "-i", `${tmp}%02d.png`, "-vf", "split[a][b];[a]palettegen=max_colors=64[p];[b][p]paletteuse", "-loop", "0", `${dir}/${name}.gif`]);
  console.log("gif", name);
}
const shot = async (p, name: string) => { await freeze(p, 0.7); await p.screenshot({ path: `${dir}/${name}.png` }); console.log("shot", name); };

/** The New project dialog for Night drive, three tracks, filled in, as on the click of Create. */
async function newProjectDialog(p) {
  await p.getByRole("button", { name: "New project" }).click();
  const d = p.getByRole("dialog", { name: "New project" });
  await d.getByTestId("add-files-input").setInputFiles(AUDIO);
  await p.waitForFunction(() => !document.body.innerText.includes("Checking the files"));
  const boxes = d.getByRole("list", { name: "Tracks" }).getByRole("textbox");
  for (const [i, n] of ["Headlights", "Overpass", "Long way round"].entries()) await boxes.nth(i).fill(n);
  await d.getByLabel("Title", { exact: true }).fill("Night drive");
  await d.getByLabel("Artist").fill("The Low Hours");
  return d;
}
/** Swaps the dialog's Cancel / Create row for `html` and locks its fields, as the app does while it works. */
const busyDialog = (p, html: string) => p.evaluate((html) => {
  const dlg = document.querySelector("dialog[open]")!;
  const create = [...dlg.querySelectorAll("button")].find((b) => /Create project|Delete/.test(b.textContent ?? ""))!;
  const row = create.parentElement!;
  const div = document.createElement("div"); div.innerHTML = html; row.replaceWith(div); div.scrollIntoView({ block: "end" });
  for (const el of dlg.querySelectorAll("fieldset,input,button")) (el as HTMLInputElement).disabled = true;
  dlg.querySelector("fieldset")?.classList.add("mk-dim");
  dlg.querySelector("[aria-label='Tracks'],ol,ul")?.closest("div")?.classList.add("mk-dim");
}, html);

const STEP1 = `<div class="mk-busy" role="status">
  <div class="mk-bar"><i style="width:55%"></i></div>
  <p><span>Making the tracks</span><span class="n">2 of 3</span></p>
</div>`;
const STEP2 = `<div class="mk-busy" role="status">
  <div class="mk-bar sweep"><i></i></div>
  <p><span>Opening Night drive…</span><span class="n">3 tracks made · uploads starting</span></p>
</div>`;
const DELETE = `<div class="mk-busy" role="status" style="margin-top:4px">
  <div class="mk-bar sweep"><i></i></div>
  <p><span>Deleting Night drive and its 3 tracks…</span></p>
</div>`;
const card = (title: string, line: string, n: string, bar: string, extra = "") =>
  `<div class="mk-toast${extra}"><div class="top"><span class="t">${title}</span><span class="x" aria-label="Hide">×</span></div>${bar}<div class="l"><span>${line}</span><span class="n">${n}</span></div></div>`;
const STACK = `<div class="mk-stack" role="status" aria-label="Work in progress">
  ${card("Night drive", "Making the tracks", "2 of 3", `<div class="mk-bar"><i style="width:55%"></i></div>`)}
  ${card("Harbour lights", "Uploading 1 track · <a>Open</a>", "38%", `<div class="mk-bar"><i style="width:38%"></i></div>`)}
</div>`;
const STACK2 = `<div class="mk-stack" role="status" aria-label="Work in progress">
  ${card("Night drive", "Opening…", "3 tracks made", `<div class="mk-bar sweep"><i></i></div>`)}
  ${card("Harbour lights", "Uploading 1 track · <a>Open</a>", "38%", `<div class="mk-bar"><i style="width:38%"></i></div>`)}
</div>`;
const STACK_PHONE = `<div class="mk-stack" role="status" aria-label="Work in progress">
  <span class="mk-more">+1 more</span>
  ${card("Night drive", "Making the tracks", "2 of 3", `<div class="mk-bar"><i style="width:55%"></i></div>`)}
</div>`;
const STACK_ELSEWHERE = `<div class="mk-stack" role="status" aria-label="Work in progress">
  ${card("Night drive · client preview", "Making the preview · <a>Open</a>", "track 2 of 3", `<div class="mk-bar sweep"><i></i></div>`)}
  ${card("Harbour lights", "Uploaded", "✓", `<div class="mk-bar"><i style="width:100%;background:var(--success)"></i></div>`, " ok")}
</div>`;

const frames: [string, (phone: boolean, theme: string) => Promise<void>, [boolean, string][]][] = [
  ["A1-tracks", async (phone, theme) => {
    const { ctx, p } = await at(phone, theme, "/projects"); await newProjectDialog(p); await busyDialog(p, STEP1);
    await shot(p, `A1-tracks-${key(phone, theme)}`); await ctx.close();
  }, [[false, "dark"], [false, "light"], [true, "dark"]]],
  ["A2-opening", async (phone, theme) => {
    const { ctx, p } = await at(phone, theme, "/projects"); await newProjectDialog(p); await busyDialog(p, STEP2);
    await shot(p, `A2-opening-${key(phone, theme)}`);
    if (!phone && theme === "dark") {
      const box = await p.locator("dialog[open] .mk-busy").boundingBox();
      await gif(p, "A2-opening-motion", { x: Math.round(box!.x) - 20, y: Math.round(box!.y) - 16, width: Math.round(box!.width) + 40, height: Math.round(box!.height) + 32 });
    }
    await ctx.close();
  }, [[false, "dark"], [false, "light"], [true, "dark"]]],
  ["A3-navigate", async (phone, theme) => {
    const { ctx, p } = await at(phone, theme, "/projects");
    await p.evaluate((css) => { const d = document.createElement("div"); d.className = "mk-nav"; d.innerHTML = "<i></i>"; document.body.append(d);
      const a = [...document.querySelectorAll("a")].find((x) => x.textContent?.includes("Night drive")); if (a) a.style.color = "var(--accent-text)"; }, "");
    await shot(p, `A3-navigate-${key(phone, theme)}`);
    if (!phone) await gif(p, "A3-navigate-motion", { x: 0, y: 0, width: 1280, height: 140 });
    await ctx.close();
  }, [[false, "dark"], [true, "dark"]]],
  ["A4-delete", async (phone, theme) => {
    const { ctx, p } = await at(phone, theme, P["Night drive"]);
    await p.getByRole("button", { name: "Project actions" }).click();
    await p.getByRole("menuitem", { name: "Delete project…" }).click();
    const d = p.getByRole("dialog"); await d.locator("input").first().fill("Night drive");
    await busyDialog(p, DELETE);
    await shot(p, `A4-delete-${key(phone, theme)}`); await ctx.close();
  }, [[false, "dark"]]],
  ["B1-stack", async (phone, theme) => {
    const { ctx, p } = await at(phone, theme, "/projects");
    await p.evaluate((h) => document.body.insertAdjacentHTML("beforeend", h), phone ? STACK_PHONE : STACK);
    await shot(p, `B1-stack-${key(phone, theme)}`);
    if (!phone && theme === "dark") {
      await p.evaluate((h) => { document.querySelector(".mk-stack")!.outerHTML = h; }, STACK2);
      await gif(p, "B1-stack-motion", { x: 880, y: 640, width: 400, height: 220 });
    }
    await ctx.close();
  }, [[false, "dark"], [false, "light"], [true, "dark"], [true, "light"]]],
  ["B2-elsewhere", async (phone, theme) => {
    const { ctx, p } = await at(phone, theme, "/profile");
    await p.evaluate((h) => document.body.insertAdjacentHTML("beforeend", h), STACK_ELSEWHERE);
    await shot(p, `B2-elsewhere-${key(phone, theme)}`); await ctx.close();
  }, [[false, "dark"], [true, "dark"]]],
];
for (const [name, fn, vs] of frames) {
  if (only && !name.startsWith(only)) continue;
  for (const [phone, theme] of vs) await fn(phone, theme);
}
await browser.close();
