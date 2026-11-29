// Spike #156: serve the playback probe. Page on :8156, audio on :8157 (a different origin, so every audio GET is a
// CORS request, as with R2). The audio server answers HTTP Range requests like R2 and logs each one (GET /__log).
// Run: npm install && npm run audio && npm run serve   then open the printed URL (a phone on the same Wi-Fi too).
import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import os from "node:os";
const here = path.dirname(new URL(import.meta.url).pathname);
const PAGE = Number(process.env.PORT || 8156), AUDIO = PAGE + 1;
const types = { ".wav": "audio/wav", ".flac": "audio/flac", ".m4a": "audio/mp4", ".webm": "audio/webm", ".aiff": "audio/aiff", ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm", ".mem": "application/octet-stream" };
const log = [];
function sendFile(req, res, f, record) {
  if (!f || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  const size = fs.statSync(f).size, m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || "");
  let start = 0, end = size - 1, status = 200;
  if (m) { status = 206; if (m[1] === "") start = Math.max(0, size - Number(m[2])); else { start = Number(m[1]); if (m[2]) end = Math.min(Number(m[2]), size - 1); } }
  if (start >= size) { res.writeHead(416, { "content-range": `bytes */${size}` }); res.end(); return; }
  if (record) log.push({ file: path.basename(f), range: req.headers.range || null, bytes: end - start + 1, at: Date.now() });
  res.writeHead(status, { "content-type": types[path.extname(f)] || "application/octet-stream", "accept-ranges": "bytes", "content-length": end - start + 1, "cache-control": "no-store", ...(status === 206 ? { "content-range": `bytes ${start}-${end}/${size}` } : {}) });
  if (req.method === "HEAD") { res.end(); return; }
  const s = fs.createReadStream(f, { start, end }); s.pipe(res); res.on("close", () => s.destroy());
}
const safe = (base, p) => { let d; try { d = decodeURIComponent(p); } catch { return null; } const f = path.join(base, path.normalize(d).replace(/^([/\\]|\.\.)+/, "")); return f.startsWith(base) ? f : null; };
http.createServer((req, res) => {
  const p = new URL(req.url, "http://x").pathname;
  if (p === "/results" && req.method === "POST") { // "Save results to the Mac" on the probe page
    let body = ""; req.setEncoding("utf8"); req.on("data", (c) => { body += c; if (body.length > 1e6) req.destroy(); });
    req.on("end", () => {
      try { JSON.parse(body); } catch { res.writeHead(400); res.end("not JSON"); return; }
      const ua = req.headers["user-agent"] || "", ios = /iPhone|iPad/.test(ua),
        app = /CriOS|Chrome/.test(ua) ? "chrome" : /FxiOS|Firefox/.test(ua) ? "firefox" : /Safari/.test(ua) ? "safari" : "browser",
        who = (ios ? "ios-" : "") + app;
      fs.mkdirSync(path.join(here, "results"), { recursive: true });
      const f = path.join("results", `device-${who}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
      fs.writeFileSync(path.join(here, f), body); console.log("saved " + f); res.end(f);
    });
    return;
  }
  if (p === "/") return sendFile(req, res, path.join(here, "probe.html"));
  if (p.startsWith("/vendor/")) return sendFile(req, res, safe(path.join(here, "node_modules/libflacjs/dist"), p.slice(8)));
  if (/^\/[\w-]+\.(js|html)$/.test(p)) return sendFile(req, res, path.join(here, p.slice(1)));
  res.writeHead(404); res.end();
}).listen(PAGE, "0.0.0.0");
http.createServer((req, res) => {
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-headers", "range");
  res.setHeader("access-control-expose-headers", "content-range, content-length, accept-ranges");
  if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
  const p = new URL(req.url, "http://x").pathname;
  if (p === "/__log") { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(log.splice(0))); return; }
  sendFile(req, res, safe(path.join(here, "audio"), p.replace(/^\/audio\//, "")), true);
}).listen(AUDIO, "0.0.0.0");
const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === "IPv4" && !i.internal).map((i) => i.address);
console.log(`Probe: http://localhost:${PAGE}/` + ips.map((ip) => `\n  on a phone (same Wi-Fi): http://${ip}:${PAGE}/`).join(""));
