// Spike #609: run the probe in real Safari (macOS) through safaridriver and write results/safari.json.
// Needs `sudo safaridriver --enable` once and `npm i selenium-webdriver`. Start `node serve.mjs` first.
import fs from "node:fs"; import path from "node:path"; import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { Builder } = require("selenium-webdriver");
const here = path.dirname(new URL(import.meta.url).pathname);
const driver = await new Builder().forBrowser("safari").build();
try {
  await driver.manage().setTimeouts({ script: 15 * 60 * 1000 });
  await driver.get(`http://localhost:${process.env.PORT || 8609}/`);
  const results = await driver.executeAsyncScript("const done = arguments[arguments.length - 1]; window.runProbe().then(done, (e) => done({ error: String(e) }));");
  fs.mkdirSync(path.join(here, "results"), { recursive: true });
  fs.writeFileSync(path.join(here, "results", "safari.json"), JSON.stringify(results, null, 1) + "\n");
  console.log(JSON.stringify(results, null, 1));
} finally {
  await driver.quit();
}
