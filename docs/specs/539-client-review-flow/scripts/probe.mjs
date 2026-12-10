// #539 probe: does playback carry over when the client moves to the next track (transport Next, and the sheet)?
import { chromium } from "/home/user/mixdown/node_modules/playwright/index.mjs";
import { readFileSync } from "node:fs";
const B = "http://localhost:3000", O = "/tmp/s539/";
const P = JSON.parse(readFileSync(O + "paths-desktop-dark.json"));
const b = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
const c = await b.newContext({ viewport: { width: 1280, height: 860 }, storageState: O + "client-desktop-dark.json" });
const p = await c.newPage();
await p.goto(B + P.review); await p.waitForLoadState("networkidle");
await p.getByRole("button", { name: /^Play / }).first().click(); await p.waitForTimeout(2000);
const state = () => p.evaluate(() => [...document.querySelectorAll("audio")].map((a) => `${a.paused ? "paused" : "playing"}@${a.currentTime.toFixed(1)}`).join(",") + " scrollY=" + scrollY + " url=" + location.search);
console.log("before", await state()); console.log(await p.locator("button[aria-label]").evaluateAll((bs) => bs.map((x) => x.getAttribute("aria-label")).join(" | ")));
await p.getByRole("link", { name: /next/i }).first().click(); await p.waitForTimeout(3000);
console.log("after Next", await state());
await p.mouse.wheel(0, 700); await p.waitForTimeout(500);
await p.getByRole("table", { name: "Tracks" }).getByText("Glasshouse", { exact: true }).click(); await p.waitForTimeout(3000);
console.log("after sheet click", await state());
await b.close();
