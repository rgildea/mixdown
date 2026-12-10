// #538 flow walk: drives the real app (local stack) through Share dialog -> link and message -> client landing, shooting every state.
import { chromium, devices } from "/home/user/mixdown/node_modules/playwright/index.mjs";
import { readFileSync, writeFileSync } from "node:fs";
const B = "http://localhost:3000", O = "/tmp/s538/", OUT = O + "shots/";
const P = JSON.parse(readFileSync(O + "paths.json"));
const ST = { studio: O + "state.json", dev2: O + "dev2-state.json", client: O + "client-state.json", none: undefined };
const PHONE = devices["iPhone 13"];
const browser = await chromium.launch();
async function ctx(who, phone, light, tall) {
  const vp = phone ? { ...PHONE, viewport: { width: 390, height: tall ? 1700 : 664 } } : { viewport: { width: 1280, height: tall ? 1500 : 860 } };
  const c = await browser.newContext({ ...vp, deviceScaleFactor: 1, storageState: ST[who], permissions: ["clipboard-read", "clipboard-write"] });
  if (light) await c.addCookies([{ name: "mixdown-theme", value: "light", domain: "localhost", path: "/" }]);
  await c.addInitScript(() => { const s = document.createElement("style"); s.textContent = "nextjs-portal{display:none!important}"; document.addEventListener("DOMContentLoaded", () => document.head.append(s)); });
  return c;
}
const settle = (p) => p.waitForLoadState("networkidle").catch(() => {}).then(() => p.waitForTimeout(1000));
const VARIANTS = [[false, false], [false, true], [true, false], [true, true]];
const name = (n, phone, light) => `${n}-${phone ? "phone" : "desktop"}-${light ? "light" : "dark"}`;
async function shot(p, n, full = true) { await p.screenshot({ path: `${OUT}${n}.png`, fullPage: full }); console.log("shot", n); }
async function four(n, who, url, prep, { full = true, tall = false } = {}) {
  for (const [phone, light] of VARIANTS) {
    const c = await ctx(who, phone, light, tall); const p = await c.newPage();
    await p.goto(B + url); await settle(p);
    if (prep) await prep(p, phone);
    await shot(p, name(n, phone, light), full);
    await c.close();
  }
}
const dialog = (p) => p.getByRole("dialog", { name: "Share with your client" });
async function openShare(p) { await p.getByRole("button", { name: /^Share(, link on)?$/ }).click(); await dialog(p).waitFor(); await p.waitForTimeout(400); }
const album = P.album;
const step = process.argv[2] ?? "all";

if (step === "all" || step === "studio") {
  // S1 the project page before sharing
  await four("01-project-unshared", "studio", album);
  // S2 the dialog on a first share, nothing picked (viewport, then the whole sheet)
  await four("02-dialog-first", "studio", album, openShare, { full: false });
  // S3 picks
  for (const [phone, light] of [[false, false], [true, false]]) {
    const c = await ctx("studio", phone, light); const p = await c.newPage();
    await p.goto(B + album); await settle(p); await openShare(p);
    const g = dialog(p).getByRole("group", { name: "Get paid before files go out?" });
    await g.getByRole("button", { name: "Yes" }).click(); await p.waitForTimeout(300);
    await shot(p, name("03a-picked-yes", phone, light), false);
    await g.getByRole("button", { name: "No" }).click(); await p.waitForTimeout(300);
    await shot(p, name("03b-picked-no", phone, light), false);
    if (!phone) {
      await dialog(p).getByRole("button", { name: "Use a lower-quality preview instead" }).click().catch(() => {}); await p.waitForTimeout(300);
      await shot(p, name("03c-no-preview", phone, light), false);
      await dialog(p).getByRole("button", { name: "Let them hear full quality" }).click().catch(() => {}); await p.waitForTimeout(300);
    }
    await c.close();
  }
  // S4 Create: "Creating…" (the Server Action slowed), then the live link
  {
    const c = await ctx("studio", false, false); const p = await c.newPage();
    await p.goto(B + album); await settle(p); await openShare(p);
    await dialog(p).getByRole("group", { name: "Get paid before files go out?" }).getByRole("button", { name: "No" }).click();
    await p.route("**/projects/**", async (r) => { if (r.request().method() === "POST") await new Promise((x) => setTimeout(x, 2500)); await r.continue(); });
    await dialog(p).getByRole("button", { name: "Create share link" }).click();
    await p.waitForTimeout(500); await shot(p, "04a-creating-desktop-dark", false);
    await dialog(p).getByLabel("Share link").waitFor({ timeout: 20_000 }); await p.waitForTimeout(800);
    await shot(p, "04b-created-desktop-dark", false);
    await p.unroute("**/projects/**");
    const url = await dialog(p).getByLabel("Share link").inputValue();
    writeFileSync(O + "paths.json", JSON.stringify({ ...P, link: new URL(url).pathname }));
    // S5 Copy link
    await dialog(p).getByRole("button", { name: "Copy link" }).click(); await p.waitForTimeout(300);
    await shot(p, "05-copied-desktop-dark", false);
    // S6 the message: typed (Not saved), Saving…, Saved
    const ta = dialog(p).getByLabel(/Message to your client/);
    await ta.scrollIntoViewIfNeeded();
    await ta.fill("Hi J.M., Low Tide has the louder vocal you asked for. One review for the band, please, by Friday.");
    await p.waitForTimeout(300); await shot(p, "06a-message-typed-desktop-dark", false);
    await p.route("**/projects/**", async (r) => { if (r.request().method() === "POST") await new Promise((x) => setTimeout(x, 1500)); await r.continue(); });
    await dialog(p).getByRole("button", { name: "Save message" }).click();
    await p.waitForTimeout(400); await shot(p, "06b-message-saving-desktop-dark", false);
    await p.getByRole("status").filter({ hasText: "Saved" }).waitFor({ timeout: 10_000 }); await p.waitForTimeout(300);
    await shot(p, "06c-message-saved-desktop-dark", false);
    await p.unroute("**/projects/**");
    await c.close();
  }
  // S7 the live dialog, whole (tall viewport) and as it first opens
  await four("07-dialog-live", "studio", album, openShare, { full: false });
  await four("07w-dialog-live-whole", "studio", album, openShare, { full: false, tall: true });
  // S8 Done: the project page with the green dot
  await four("08-project-shared", "studio", album);
}

const L = () => JSON.parse(readFileSync(O + "paths.json")).link;

if (step === "all" || step === "own") {
  // S9 the studio opens its own link, then Preview as client
  await four("09-own-link", "studio", L());
  const c = await ctx("studio", false, false); const p = await c.newPage();
  await p.goto(B + L()); await settle(p);
  await p.getByRole("button", { name: "Preview as client" }).click();
  await p.waitForURL(/\/review\//, { timeout: 20_000 }); await settle(p);
  await shot(p, "10-preview-as-client-desktop-dark");
  await c.close();
}

if (step === "all" || step === "client") {
  // C1 the client's landing (no session)
  await four("11-landing", "none", L());
  // C2 Listen: "Opening…" then the review page
  for (const [phone, light] of [[false, false], [true, false]]) {
    const c = await ctx("none", phone, light); const p = await c.newPage();
    await p.goto(B + L()); await settle(p);
    if (!phone) await p.route("**/s/**", async (r) => { if (r.request().method() === "POST") await new Promise((x) => setTimeout(x, 2000)); await r.continue(); });
    await p.getByRole("button", { name: "Listen" }).click();
    if (!phone) { await p.waitForTimeout(500); await shot(p, "12a-opening-desktop-dark", false); }
    await p.waitForURL(/\/review\//, { timeout: 30_000 });
    await p.waitForTimeout(150); await shot(p, name("12b-review-first-paint", phone, light), false);
    await settle(p); await shot(p, name("12c-review-loaded-top", phone, light), false);
    if (!phone) writeFileSync(O + "client-state.json", JSON.stringify(await c.storageState()));
    if (!phone) writeFileSync(O + "paths.json", JSON.stringify({ ...JSON.parse(readFileSync(O + "paths.json")), review: new URL(p.url()).pathname }));
    await c.close();
  }
  const R = JSON.parse(readFileSync(O + "paths.json")).review;
  await four("13-review-page", "client", R);
  // C3 the returning client opens the link again
  await four("14-landing-returning", "client", L());
  // C4 a signed-in engineer from another studio opens it
  {
    const c = await ctx("dev2", false, false); const p = await c.newPage();
    await p.goto(B + L()); await settle(p); await shot(p, "15-landing-other-engineer-desktop-dark");
    await c.close();
  }
  // C5 a bad link
  {
    const c = await ctx("none", false, false); const p = await c.newPage();
    await p.goto(B + "/s/not-a-token"); await settle(p); await shot(p, "16-landing-invalid-desktop-dark");
    await c.close();
  }
}

if (step === "revoke") {
  const c = await ctx("studio", false, false); const p = await c.newPage();
  await p.goto(B + album); await settle(p); await openShare(p);
  let msg = "";
  p.on("dialog", async (d) => { msg = d.message(); await d.accept(); });
  await dialog(p).getByRole("button", { name: "Revoke" }).click();
  await p.waitForTimeout(2500); await settle(p);
  console.log("confirm said:", msg);
  await shot(p, "17-dialog-after-revoke-desktop-dark", false);
  await c.close();
  await four("18-landing-revoked", "none", L());
  const R = JSON.parse(readFileSync(O + "paths.json")).review;
  const c2 = await ctx("client", false, false); const p2 = await c2.newPage();
  await p2.goto(B + R); await settle(p2); await shot(p2, "19-review-after-revoke-desktop-dark");
  await p2.goto(B + L()); await settle(p2); await shot(p2, "19b-landing-revoked-returning-desktop-dark");
  await c2.close();
}
await browser.close();
