// #539 flow walk: drives the real app (local stack, seeded by seed.spec.ts) as a client: the link -> listen -> comment
// -> Submit review, shooting every state. Usage: node walk.mjs <step> [variant filter]. Paths are from the cloud session
// that made it (/tmp/s539/, /home/user/mixdown/).
import { chromium, devices } from "/home/user/mixdown/node_modules/playwright/index.mjs";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
const B = "http://localhost:3000", O = "/tmp/s539/", OUT = O + "shots/";
mkdirSync(OUT, { recursive: true });
const PHONE = devices["iPhone 13"];
const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
const step = process.argv[2] ?? "album";
const only = process.argv[3];
async function ctx(phone, light, state) {
  const vp = phone ? { ...PHONE, viewport: { width: 390, height: 664 } } : { viewport: { width: 1280, height: 860 } };
  const c = await browser.newContext({ ...vp, deviceScaleFactor: 1, storageState: state });
  if (light) await c.addCookies([{ name: "mixdown-theme", value: "light", domain: "localhost", path: "/" }]);
  await c.addInitScript(() => { const s = document.createElement("style"); s.textContent = "nextjs-portal{display:none!important}"; document.addEventListener("DOMContentLoaded", () => document.head.append(s)); });
  return c;
}
const settle = (p) => p.waitForLoadState("networkidle").catch(() => {}).then(() => p.waitForTimeout(900));
const VARIANTS = [[false, false], [false, true], [true, false], [true, true]].filter(([ph, l]) => !only || only === `${ph ? "phone" : "desktop"}-${l ? "light" : "dark"}`);
let cur = "";
async function shot(p, n, full = false) { const f = `${n}-${cur}`; await p.screenshot({ path: `${OUT}${f}.png`, fullPage: full }); console.log("shot", f); }
const slow = (p, glob, ms) => p.route(glob, async (r) => { if (r.request().method() === "POST") await new Promise((x) => setTimeout(x, ms)); await r.continue().catch(() => {}); });
const sheet = (p) => p.getByRole("table", { name: "Tracks" });

if (step === "album") for (const [phone, light] of VARIANTS) {
  cur = `${phone ? "phone" : "desktop"}-${light ? "light" : "dark"}`;
  const PF = O + `paths-${cur}.json`; const P = JSON.parse(readFileSync(PF));
  const c = await ctx(phone, light); const p = await c.newPage();
  // C1 landing
  await p.goto(B + P.link); await settle(p); await shot(p, "01-landing");
  // C2 Listen: Opening… then the review page
  await slow(p, "**/s/**", 1500);
  await p.getByRole("button", { name: "Listen" }).click();
  await p.waitForTimeout(400); await shot(p, "02-opening");
  await p.waitForURL(/\/review\//, { timeout: 30_000 });
  await p.unroute("**/s/**");
  await p.waitForTimeout(100); await shot(p, "03-first-paint");
  await settle(p); await p.waitForTimeout(1500); await shot(p, "04-review-top");
  await shot(p, "04w-review-whole", true);
  writeFileSync(PF, JSON.stringify({ ...P, review: new URL(p.url()).pathname }));
  // C3 play
  const play = p.getByRole("button", { name: /^Play / }).first();
  await play.scrollIntoViewIfNeeded(); await play.click(); await p.waitForTimeout(2500);
  await shot(p, "05-playing");
  // the version picker (Low Tide has v1 and v2)
  const vp = p.getByRole("button", { name: /v2 low_tide_mix4/ }).first();
  if (await vp.isVisible().catch(() => false)) { await vp.click(); await p.waitForTimeout(400); await shot(p, "05b-version-menu"); await p.keyboard.press("Escape"); await p.waitForTimeout(300); }
  // C4 seek on the waveform, then start a comment (the composer opens: name, time pill)
  const seek = p.getByRole("slider", { name: "Seek" }).first();
  const bb = await seek.boundingBox();
  if (bb) await p.mouse.click(bb.x + bb.width * 0.42, bb.y + bb.height / 2);
  await p.waitForTimeout(600);
  await shot(p, "06-seeked");
  const box = p.getByLabel("Comment", { exact: true });
  await box.scrollIntoViewIfNeeded(); await box.click(); await p.waitForTimeout(500);
  await shot(p, "07-composer-open");
  await box.fill("The vocal sits better now, but the snare gets lost in the chorus here.");
  const nameField = p.getByRole("form", { name: "New comment" }).getByLabel("Your name");
  if (await nameField.isVisible().catch(() => false)) await nameField.fill("J.M.");
  await p.waitForTimeout(300); await shot(p, "08-composer-typed");
  // Post: Posting… then the comment in the list
  await slow(p, "**/review/**", 1500);
  await p.getByRole("button", { name: "Post comment" }).click();
  await p.waitForTimeout(400); await shot(p, "09-posting");
  await p.getByText("The vocal sits better now").first().waitFor({ timeout: 20_000 });
  await p.unroute("**/review/**"); await settle(p);
  await shot(p, "10-posted");
  await shot(p, "10w-posted-whole", true);
  // C5 another track from the sheet
  await sheet(p).scrollIntoViewIfNeeded();
  await shot(p, "11-sheet");
  await sheet(p).getByText("Paper Lanterns", { exact: true }).first().click();
  await p.waitForTimeout(200); await shot(p, "12a-track-switching");
  await settle(p); await shot(p, "12b-track-2");
  // C6 verdicts: approve Low Tide, request changes on Paper Lanterns (no comment there yet)
  await sheet(p).scrollIntoViewIfNeeded();
  await p.getByRole("group", { name: "Your review of Low Tide" }).getByRole("button", { name: "Approve" }).click();
  await p.getByRole("group", { name: "Your review of Paper Lanterns" }).getByRole("button", { name: "Request changes" }).click();
  await p.waitForTimeout(400); await shot(p, "13-verdicts");
  const review = p.getByRole("region", { name: "Your review" });
  await review.scrollIntoViewIfNeeded(); await shot(p, "14-review-card");
  // Submit with a request and no reason: the red line, focus moves
  await review.getByRole("button", { name: "Submit review" }).click();
  await p.waitForTimeout(500); await shot(p, "15-missing-reason");
  // Give a reason in the note, Submit: the confirm dialog
  await review.getByLabel(/Note to the studio/).fill("Paper Lanterns: the intro pad is too loud against the guitar. Everything else is close.");
  await review.getByRole("button", { name: "Submit review" }).click();
  await p.waitForTimeout(500); await shot(p, "16-confirm");
  const dlg = p.getByRole("dialog");
  const nm = dlg.getByLabel(/name/i);
  if (await nm.isVisible().catch(() => false) && !(await nm.inputValue())) await nm.fill("J.M.");
  await slow(p, "**/review/**", 1500);
  await dlg.getByRole("button", { name: "Submit review" }).click();
  await p.waitForTimeout(400); await shot(p, "17-sending");
  await p.getByText("Review sent to the studio").waitFor({ timeout: 20_000 });
  await p.unroute("**/review/**"); await settle(p);
  await shot(p, "18-sent");
  await shot(p, "18w-sent-whole", true);
  const em = p.getByRole("region", { name: "Hear about the next version" });
  await em.scrollIntoViewIfNeeded(); await shot(p, "18b-email-prompt");
  await em.getByRole("textbox").fill("jm@example.test"); await em.getByRole("button", { name: "Email me" }).click();
  await p.waitForTimeout(2500); await settle(p); await shot(p, "18c-email-on");
  await p.getByRole("button", { name: "Start another review" }).click().catch(() => {});
  await p.waitForTimeout(800); await shot(p, "18d-another-review");
  writeFileSync(O + `client-${cur}.json`, JSON.stringify(await c.storageState()));
  // C7 come back later: the page again, and the link again
  await p.goto(B + JSON.parse(readFileSync(PF)).review); await settle(p);
  await shot(p, "19-back-review-top"); await shot(p, "19w-back-review-whole", true);
  await p.goto(B + P.link); await settle(p); await shot(p, "20-back-link");
  await p.goto(B + JSON.parse(readFileSync(PF)).review + "/record"); await settle(p); await shot(p, "21-record", true);
  await c.close();
}
if (step === "single") for (const [phone, light] of VARIANTS) {
  cur = `${phone ? "phone" : "desktop"}-${light ? "light" : "dark"}`;
  const P = JSON.parse(readFileSync(O + `paths-${cur}.json`));
  const c = await ctx(phone, light); const p = await c.newPage();
  await p.goto(B + P.singleLink); await settle(p);
  await p.getByRole("button", { name: "Listen" }).click();
  await p.waitForURL(/\/review\//, { timeout: 30_000 }); await settle(p);
  await shot(p, "30-single-top"); await shot(p, "30w-single-whole", true);
  const review = p.getByRole("region", { name: "Your review" });
  await review.getByRole("button", { name: "Approve" }).click(); await p.waitForTimeout(300);
  await review.scrollIntoViewIfNeeded(); await shot(p, "31-single-approve");
  await review.getByRole("button", { name: "Submit review" }).click(); await p.waitForTimeout(500);
  const dlg = p.getByRole("dialog"); await shot(p, "32-single-confirm");
  await dlg.getByLabel(/name/i).fill("A.V.");
  await dlg.getByRole("button", { name: "Submit review" }).click();
  await p.getByText("Review sent to the studio").waitFor({ timeout: 20_000 }); await settle(p);
  await shot(p, "33-single-sent"); await shot(p, "33w-single-sent-whole", true);
  await c.close();
}
await browser.close();
