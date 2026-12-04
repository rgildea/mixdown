// Screenshots every frame of ../mock.html in both themes (Playwright's Chromium):
//   node docs/specs/190-mastering-stats/scripts/shoot.mjs
import { createRequire } from "node:module";

// Playwright from the project or, failing that, the global install (NODE_PATH).
const { chromium } = createRequire(import.meta.url)("playwright");
import { fileURLToPath } from "node:url";
import path from "node:path";

const dir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1100, height: 1000 }, deviceScaleFactor: 2 });
for (const theme of ["dark", "light"]) {
  await page.goto(`file://${dir}/mock.html?theme=${theme}`);
  await page.evaluate(() => document.fonts.ready);
  for (const f of await page.$$("[data-shot]")) {
    const name = await f.getAttribute("data-shot");
    await f.screenshot({ path: `${dir}/${name}-${theme}.png` });
  }
}
await browser.close();
