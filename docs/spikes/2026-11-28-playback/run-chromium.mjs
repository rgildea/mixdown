// Spike #156: run the probe in headless Chromium (Playwright) under throttled networks, and the in-browser encoder
// on a WAV. Needs `npm run serve` running. Usage: node run-chromium.mjs [profiles] [path/to/real.wav]
import { createRequire } from "node:module"; import fs from "node:fs";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT || "playwright");
const PROFILES = { fast: [40e6, 20], good4g: [12e6, 50], weak4g: [4e6, 100], slow: [1.6e6, 150] }; // bits/s, RTT ms
const which = (process.argv[2] || Object.keys(PROFILES).join(",")).split(",");
const FILES = process.env.FILES ? process.env.FILES.split(",") : ["test-24.wav", "test-24.flac", "test-24-noseek.flac", "test-f32.wav", "test-aac256.m4a", "test-opus160.webm"];
const REPEAT = Number(process.env.REPEAT || 1), PLAY_MS = Number(process.env.PLAY_MS || 12000), SKIP_EXTRA = !!process.env.FILES;
const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
const page = await browser.newPage();
await page.goto("http://localhost:8156/");
console.log(JSON.stringify({ info: await page.evaluate(() => ({ ...probe.info() })), enc: await page.evaluate(() => probe.encoderSupport()) }));
const cdp = await page.context().newCDPSession(page);
await cdp.send("Network.enable"); await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
let bytes = 0; cdp.on("Network.dataReceived", (e) => (bytes += e.encodedDataLength || e.dataLength));
for (const prof of which) {
  const [bps, rtt] = PROFILES[prof];
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: rtt, downloadThroughput: bps / 8, uploadThroughput: bps / 8 });
  for (let rep = 0; rep < REPEAT; rep++) for (const f of FILES) { bytes = 0; const r = await page.evaluate(([f, ms]) => probe.trial(f, 45, ms), [f, PLAY_MS]); console.log(JSON.stringify({ profile: prof, ...r, mbReceived: +(bytes / 1e6).toFixed(1) })); }
  if (!SKIP_EXTRA) for (const [a, b] of [["test-24.flac", "test-24.wav"], ["test-24.wav", "test-24.flac"], ["test-aac256.m4a", "test-24.flac"]]) console.log(JSON.stringify({ profile: prof, ...(await page.evaluate(([a, b]) => probe.abSwitch(a, b), [a, b])) }));
}
await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
// Encoder benchmark: any WAV placed in audio/ (name it with the 3rd argument), or the 24-bit test file.
const wav = process.argv[3] || "test-24.wav";
if (!SKIP_EXTRA) for (const level of [0, 5, 8]) console.log(JSON.stringify({ encode: wav, level, ...(await page.evaluate(([w, l]) => probe.encodeServed(w, l), [wav, level])) }));
await browser.close();
