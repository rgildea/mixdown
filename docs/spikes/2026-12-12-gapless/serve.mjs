// Spike #609: serve the gapless probe. Page on :8609, audio on :8610 (another origin, so every audio GET is a CORS
// request, as with R2) with HTTP Range answers like R2's. Run: ./make-test-audio.sh && node serve.mjs
import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import os from "node:os";
const here = path.dirname(new URL(import.meta.url).pathname);
const PAGE = Number(process.env.PORT || 8609), AUDIO = PAGE + 1;
const types = { ".wav": "audio/wav", ".flac": "audio/flac", ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".aac": "audio/aac", ".html": "text/html; charset=utf-8" };
function sendFile(req, res, f) {
  if (!f || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  const size = fs.statSync(f).size, m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || "");
  let start = 0, end = size - 1, status = 200;
  if (m) { status = 206; if (m[1] === "") start = Math.max(0, size - Number(m[2])); else { start = Number(m[1]); if (m[2]) end = Math.min(Number(m[2]), size - 1); } }
  if (start >= size) { res.writeHead(416, { "content-range": `bytes */${size}` }); res.end(); return; }
  res.writeHead(status, { "content-type": types[path.extname(f)] || "application/octet-stream", "accept-ranges": "bytes", "content-length": end - start + 1, "cache-control": "no-store", ...(status === 206 ? { "content-range": `bytes ${start}-${end}/${size}` } : {}) });
  if (req.method === "HEAD") { res.end(); return; }
  const s = fs.createReadStream(f, { start, end }); s.pipe(res); res.on("close", () => s.destroy());
}
const audioFile = (p) => { const name = path.basename(p); return /^[\w-]+\.(wav|flac|mp3|m4a|aac)$/.test(name) ? path.join(here, "audio", name) : null; };
http.createServer((req, res) => {
  const p = new URL(req.url, "http://x").pathname;
  if (p === "/results" && req.method === "POST") { // "Save results to the Mac" on the probe page
    let body = ""; req.setEncoding("utf8"); req.on("data", (c) => { body += c; if (body.length > 1e6) req.destroy(); });
    req.on("end", () => {
      try { JSON.parse(body); } catch { res.writeHead(400); res.end("not JSON"); return; }
      const ua = req.headers["user-agent"] || "", ios = /iPhone|iPad/.test(ua),
        app = /CriOS|Chrome/.test(ua) ? "chrome" : /FxiOS|Firefox/.test(ua) ? "firefox" : /Safari/.test(ua) ? "safari" : "browser";
      fs.mkdirSync(path.join(here, "results"), { recursive: true });
      const f = path.join("results", `device-${ios ? "ios-" : ""}${app}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
      fs.writeFileSync(path.join(here, f), body); console.log("saved " + f); res.end(f);
    });
    return;
  }
  if (p === "/") return sendFile(req, res, path.join(here, "probe.html"));
  res.writeHead(404); res.end();
}).listen(PAGE, "0.0.0.0");
http.createServer((req, res) => {
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-headers", "range");
  res.setHeader("access-control-expose-headers", "content-range, content-length, accept-ranges");
  if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
  sendFile(req, res, audioFile(new URL(req.url, "http://x").pathname));
}).listen(AUDIO, "0.0.0.0");
const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === "IPv4" && !i.internal).map((i) => i.address);
console.log(`Probe: http://localhost:${PAGE}/` + ips.map((ip) => `\n  on a phone (same Wi-Fi): http://${ip}:${PAGE}/`).join(""));
