// Draws the favicon (#231): the wordmark's four meter bars, the third amber, on a graphite tile.
// Each size has its own grid so the bars land on whole pixels. Writes apps/web/src/app/favicon.ico
// (16, 32, 48) and apple-icon.png (180). Run from the repo root: node scripts/favicon.mjs
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const { chromium } = require("@playwright/test");

// Dark-theme tokens (globals.css): the icon looks the same in both themes.
const SURFACE = "#1b1a17";
const LINE_STRONG = "#3d3a34";
const FOREGROUND = "#ece7de";
const PRIMARY = "#e8a54b";

// Per size: tile corner radius, bar width, bar corner radius, and each bar's [x, y, height].
const GRIDS = {
  16: { tile: 3.5, w: 2, r: 0, bars: [[3, 6, 5], [6, 3, 11], [9, 5, 7], [12, 7, 3]] },
  32: { tile: 7, w: 4, r: 1, bars: [[5, 11, 10], [11, 6, 20], [17, 9, 14], [23, 13, 6]] },
  48: { tile: 10.5, w: 6, r: 1.5, bars: [[9, 16, 16], [17, 9, 30], [25, 13, 22], [33, 19, 10]] },
};

function svg(size, { tile, w, r, bars }, { fullBleed = false } = {}) {
  const bg = fullBleed
    ? `<rect width="${size}" height="${size}" fill="${SURFACE}"/>` // iOS rounds the corners itself
    : `<rect x="0.5" y="0.5" width="${size - 1}" height="${size - 1}" rx="${tile}" fill="${SURFACE}" stroke="${LINE_STRONG}"/>`;
  const rects = bars
    .map(([x, y, h], i) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${i === 2 ? PRIMARY : FOREGROUND}"/>`)
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${bg}${rects}</svg>`;
}

async function png(page, markup, size) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>html,body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${markup}`);
  return page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
}

// ICO with PNG entries (supported by every current browser).
function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i;
    header.writeUInt8(size, e);
    header.writeUInt8(size, e + 1);
    header.writeUInt16LE(1, e + 4); // colour planes
    header.writeUInt16LE(32, e + 6); // bits per pixel
    header.writeUInt32LE(data.length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...images.map((im) => im.data)]);
}

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
const images = [];
for (const size of [16, 32, 48]) images.push({ size, data: await png(page, svg(size, GRIDS[size]), size) });
writeFileSync("apps/web/src/app/favicon.ico", ico(images));

// 180px home-screen icon: the 48 grid scaled up (no pixel snapping needed at this size).
const apple = svg(48, GRIDS[48], { fullBleed: true }).replace('width="48" height="48"', 'width="180" height="180"');
writeFileSync("apps/web/src/app/apple-icon.png", await png(page, apple, 180));
await browser.close();
console.log("Wrote apps/web/src/app/favicon.ico and apps/web/src/app/apple-icon.png");
