// Spike #609: run the probe headless and write results/<browser>.json. BROWSER=chromium|firefox|webkit (default
// chromium). Start `node serve.mjs` first. Needs playwright (the cloud container has it; elsewhere `npm i playwright`).
import fs from "node:fs"; import path from "node:path"; import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const pw = require("playwright");
const name = process.env.BROWSER || "chromium";
const here = path.dirname(new URL(import.meta.url).pathname);
const opts = name === "chromium" ? { args: ["--autoplay-policy=no-user-gesture-required"] }
  : name === "firefox" ? { firefoxUserPrefs: { "media.autoplay.default": 0, "media.autoplay.block-webaudio": false } } : {};
const browser = await pw[name].launch(opts);
const page = await browser.newPage();
page.on("console", (m) => m.type() === "error" && console.error(m.text()));
await page.goto(`http://localhost:${process.env.PORT || 8609}/${process.env.METHODS ? `?methods=${process.env.METHODS}${process.env.QS ?? ""}` : ""}`);
const results = await page.evaluate(() => window.runProbe());
await browser.close();
fs.mkdirSync(path.join(here, "results"), { recursive: true });
if (!process.env.METHODS) fs.writeFileSync(path.join(here, "results", `${name}.json`), JSON.stringify(results, null, 1) + "\n");
console.table(results.joins.map(({ method, format, silenceMs, jump, offset, dip, note }) => ({ method, format, silenceMs, jump, offset, dip, note })));
console.table(results.decoded);
