// Spike #73: render one WAV's waveform with every candidate measure + scaling, as an SVG to compare.
//   node render.mjs <file.wav> <out.svg> [--slices 2000] [--marks "16:verse,62.5:chorus"]
// Prints BS.1770 integrated loudness and LRA so they can be checked against
//   ffmpeg -nostats -i <file.wav> -af ebur128 -f null -
import { openSync, readSync, fstatSync, writeFileSync } from "node:fs";
import { createAnalyzer, standardMeasures, series, linear, contrastStretch, dbWindow, adaptiveWindow, quantile } from "./loudness.mjs";

const [, , input, output, ...rest] = process.argv;
if (!input || !output) {
  console.error("usage: node render.mjs <file.wav> <out.svg> [--slices N] [--marks t:label,...] [--title text]");
  process.exit(1);
}
const opt = (name, dflt) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : dflt;
};
const SLICES = Number(opt("slices", 2000));
const marks = (opt("marks", "") || "")
  .split(",")
  .filter(Boolean)
  .map((m) => m.split(":"))
  .map(([t, l]) => ({ t: Number(t), l }));

// ---- WAV reader (PCM int 16/24/32 and float 32), chunked like scan-audio.ts ----
const fd = openSync(input);
const size = fstatSync(fd).size;
const read = (at, len) => {
  const b = Buffer.alloc(len);
  const n = readSync(fd, b, 0, len, at);
  return b.subarray(0, n);
};
if (read(0, 4).toString() !== "RIFF") throw new Error("not a WAV");
let fmt = null;
let dataStart = 0;
let dataBytes = 0;
for (let at = 12; at + 8 <= size; ) {
  const head = read(at, 8);
  const id = head.toString("latin1", 0, 4);
  const len = head.readUInt32LE(4);
  if (id === "fmt ") {
    const f = read(at + 8, Math.min(len, 40));
    let code = f.readUInt16LE(0);
    if (code === 0xfffe) code = f.readUInt16LE(24);
    fmt = { code, channels: f.readUInt16LE(2), sampleRate: f.readUInt32LE(4), bytes: f.readUInt16LE(14) / 8 };
  } else if (id === "data") {
    dataStart = at + 8;
    dataBytes = Math.min(len || size, size - dataStart);
    break;
  }
  at += 8 + len + (len % 2);
}
const frameBytes = fmt.channels * fmt.bytes;
const frames = Math.floor(dataBytes / frameBytes);
const an = createAnalyzer({ sampleRate: fmt.sampleRate, channels: fmt.channels, frames, slices: SLICES });
const CHUNK = 4 * 1024 * 1024 - ((4 * 1024 * 1024) % frameBytes);
const t0 = performance.now();
for (let at = 0; at < frames * frameBytes; at += CHUNK) {
  const buf = read(dataStart + at, Math.min(CHUNK, frames * frameBytes - at));
  const n = buf.length / fmt.bytes;
  const s = new Float32Array(n);
  if (fmt.code === 3) for (let i = 0; i < n; i++) s[i] = buf.readFloatLE(i * 4);
  else if (fmt.bytes === 2) for (let i = 0; i < n; i++) s[i] = buf.readInt16LE(i * 2) / 32768;
  else if (fmt.bytes === 3) for (let i = 0; i < n; i++) s[i] = buf.readIntLE(i * 3, 3) / 8388608;
  else for (let i = 0; i < n; i++) s[i] = buf.readInt32LE(i * 4) / 2147483648;
  an.push(s);
}
const a = an.finish();
const seconds = frames / fmt.sampleRate;
const std = standardMeasures(a);
console.log(
  `${input}: ${seconds.toFixed(1)} s, ${fmt.sampleRate} Hz, ${fmt.channels} ch, ${fmt.bytes * 8}-bit; ` +
    `analysed in ${(performance.now() - t0).toFixed(0)} ms (Node, incl. decode)`,
);
const spread = (d) => (quantile(d, 0.99) - quantile(Array.from(d).filter((x) => x > -70), 0.05)).toFixed(1);
console.log(`5th..99th percentile spread: momentary ${spread(series(a, "loudness", 400))} LU, short-term ${spread(series(a, "loudness", 3000))} LU, RMS ${spread(series(a, "rms", 400))} dB, peak ${spread(series(a, "peak"))} dB`);
console.log(
  `Integrated ${std.integrated.toFixed(1)} LUFS, LRA ${std.lra.toFixed(1)} LU (${std.lraLow.toFixed(1)} .. ${std.lraHigh.toFixed(1)})`,
);

// ---- Rows to compare ----
const peakDb = series(a, "peak");
const rmsDb = series(a, "rms", 0);
const rms400 = series(a, "rms", 400);
const mom = series(a, "loudness", 400);
const short = series(a, "loudness", 3000);
const rows = [
  { label: "A. Sample peak, linear (today)", h: linear(peakDb) },
  { label: "B. Sample peak, contrast stretch 2–99% (#65 option 1)", h: contrastStretch(peakDb) },
  { label: "C. RMS per slice, linear", h: linear(rmsDb) },
  { label: "D. Momentary loudness (400 ms, K-weighted), fixed 20 LU window", h: dbWindow(mom, { span: 20 }) },
  { label: "E. RMS 400 ms, adaptive dB window (track's 5th–99th pct, 8–24 dB)", h: adaptiveWindow(rms400) },
  { label: "F. Momentary loudness (400 ms), adaptive window", h: adaptiveWindow(mom) },
  { label: "G. Short-term loudness (3 s), adaptive window", h: adaptiveWindow(short) },
  { label: "H. F as solid bar + sample peak (same window) as outline", h: adaptiveWindow(mom), ghost: adaptiveWindow(peakDb) },
];

// ---- SVG: bars grouped to ~300 per row (max of each group), like a ~1,000 px player with 3 px bars ----
const W = 1000;
const ROW = 92;
const BAR_H = 64;
const BARS = 250;
const title = opt("title", input.split("/").pop());
let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W + 40}" height="${rows.length * ROW + 60}" viewBox="0 0 ${W + 40} ${rows.length * ROW + 60}" font-family="ui-monospace,Menlo,monospace" font-size="12">
<rect width="100%" height="100%" fill="#161616"/>
<text x="20" y="24" fill="#e8e8e8" font-size="13">${esc(title)} · ${fmtTime(seconds)} · I ${std.integrated.toFixed(1)} LUFS · LRA ${std.lra.toFixed(1)} LU</text>\n`;
const group = (h) => {
  const out = [];
  for (let b = 0; b < BARS; b++) {
    const s = Math.floor((b * h.length) / BARS);
    const e = Math.max(s + 1, Math.floor(((b + 1) * h.length) / BARS));
    let m = 0;
    for (let i = s; i < e; i++) m = Math.max(m, h[i]);
    out.push(m);
  }
  return out;
};
rows.forEach((r, ri) => {
  const top = 44 + ri * ROW;
  const mid = top + 18 + BAR_H / 2;
  svg += `<text x="20" y="${top + 10}" fill="#b5b5b5">${esc(r.label)}</text>\n`;
  for (const m of marks) {
    const x = 20 + (m.t / seconds) * W;
    svg += `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${top + 16}" y2="${top + 18 + BAR_H}" stroke="#f2a33a" stroke-opacity="0.45" stroke-dasharray="2 3"/>`;
  }
  const bw = W / BARS;
  const draw = (hs, attrs) =>
    hs
      .map((v, i) => {
        const hh = Math.max(1, v * BAR_H);
        return `<rect x="${(20 + i * bw).toFixed(2)}" y="${(mid - hh / 2).toFixed(1)}" width="${(bw * 0.6).toFixed(2)}" height="${hh.toFixed(1)}" ${attrs}/>`;
      })
      .join("");
  if (r.ghost) svg += draw(group(r.ghost), `fill="none" stroke="#6f6f6f" stroke-width="0.6"`) + "\n";
  svg += draw(group(r.h), `fill="#cfcfcf"`) + "\n";
});
for (const m of marks) {
  const x = 20 + (m.t / seconds) * W;
  svg += `<text x="${(x + 3).toFixed(1)}" y="${44 + rows.length * ROW}" fill="#f2a33a" font-size="11">${esc(m.l)}</text>`;
}
svg += "</svg>\n";
writeFileSync(output, svg);
console.log(`wrote ${output}`);

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
}
function fmtTime(s) {
  return `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
}
