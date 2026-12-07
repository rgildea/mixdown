import { chromium } from "/home/user/mixdown/node_modules/playwright/index.mjs";
import { readFileSync } from "node:fs";
const P = JSON.parse(readFileSync("/tmp/s541/paths.json"));
const b = await chromium.launch(); const c = await b.newContext({ storageState: "/tmp/s541/state.json" }); const p = await c.newPage();
await p.goto("http://localhost:3000" + P.album + "/delivery"); await p.waitForLoadState("networkidle");
await p.getByRole("radio", { name: /Free download/ }).check();
await p.getByRole("button", { name: /^Release (to|files)/ }).last().click();
await p.getByRole("heading", { level: 1, name: "Delivery" }).waitFor({ timeout: 30000 });
console.log("released"); await b.close();
