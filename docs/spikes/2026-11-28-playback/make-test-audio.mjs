// Spike #156: generate synthetic test audio (not music) for the playback probe. Node 22, no ffmpeg needed.
// Writes audio/: test-24.wav, test-f32.wav (peaks +1 dBFS in one section), test-24.aiff, test-24.flac (seektable),
// test-24-noseek.flac; and, if ffmpeg is on PATH, test-aac256.m4a and test-opus160.webm.
import fs from "node:fs"; import path from "node:path"; import { createRequire } from "node:module"; import { execFileSync } from "node:child_process";
const require = createRequire(import.meta.url);
// asm.js build: the WASM build fails to load in Node 22 (it tries fetch() on a file path).
const Flac = require("libflacjs/dist/libflac.js");
const { encodeFlac } = require("./flac-writer.js");
await new Promise((r) => (Flac.isReady() ? r() : Flac.on("ready", r)));
const dir = path.join(path.dirname(new URL(import.meta.url).pathname), "audio"); fs.mkdirSync(dir, { recursive: true });
const SR = 48000, CH = 2, SECS = Number(process.env.SECS || 90), N = SR * SECS;
// Deterministic "song": a pad chord, a kick every beat, hats, noise bursts; one loud section (60-75 s) for the float test.
let seed = 156; const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296) * 2 - 1;
const L = new Float64Array(N), R = new Float64Array(N); const beat = Math.round(SR * 60 / 124);
for (let i = 0; i < N; i++) {
  const t = i / SR, b = i % beat, kick = b < 4000 ? Math.sin(2 * Math.PI * (50 + 80 * Math.exp(-b / 400)) * b / SR) * Math.exp(-b / 1800) : 0;
  const hat = (i + beat / 2) % beat < 600 ? rnd() * 0.15 * Math.exp(-((i + beat / 2) % beat) / 150) : 0;
  const pad = 0.12 * (Math.sin(2 * Math.PI * 220 * t) + Math.sin(2 * Math.PI * 277.2 * t) + Math.sin(2 * Math.PI * 329.6 * t));
  const noise = 0.05 * rnd();
  L[i] = 0.6 * kick + hat + pad + noise; R[i] = 0.6 * kick + hat * 0.8 + pad * 0.9 + 0.05 * rnd();
}
const loud = (t) => (t >= 60 && t < 75 ? 1.6 : 0.7);
const f32 = new Float32Array(N * CH), i24 = new Int32Array(N * CH);
for (let i = 0; i < N; i++) for (let c = 0; c < CH; c++) {
  const x = (c ? R[i] : L[i]) * loud(i / SR); f32[i * CH + c] = x;
  i24[i * CH + c] = Math.max(-8388608, Math.min(8388607, Math.round(Math.max(-1, Math.min(1, x * 0.7)) * 8388607))); // fixed-point copy never clips
}
function wav(bits, float, data) {
  const bytes = bits / 8, len = N * CH * bytes, buf = Buffer.alloc(44 + len);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + len, 4); buf.write("WAVEfmt ", 8); buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(float ? 3 : 1, 20); buf.writeUInt16LE(CH, 22); buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * CH * bytes, 28);
  buf.writeUInt16LE(CH * bytes, 32); buf.writeUInt16LE(bits, 34); buf.write("data", 36); buf.writeUInt32LE(len, 40);
  for (let k = 0; k < data.length; k++) { if (float) buf.writeFloatLE(data[k], 44 + k * 4); else buf.writeIntLE(data[k], 44 + k * 3, 3); }
  return buf;
}
function aiff() {
  const len = N * CH * 3, buf = Buffer.alloc(54 + len);
  buf.write("FORM", 0); buf.writeUInt32BE(46 + len, 4); buf.write("AIFFCOMM", 8); buf.writeUInt32BE(18, 16);
  buf.writeUInt16BE(CH, 20); buf.writeUInt32BE(N, 22); buf.writeUInt16BE(24, 26);
  buf.writeUInt16BE(0x400e, 28); buf.writeUInt32BE(0xbb800000, 30); buf.writeUInt32BE(0, 34); // 48000 as 80-bit extended
  buf.write("SSND", 38); buf.writeUInt32BE(8 + len, 42); buf.writeUInt32BE(0, 46); buf.writeUInt32BE(0, 50);
  for (let k = 0; k < i24.length; k++) buf.writeIntBE(i24[k], 54 + k * 3, 3);
  return buf;
}
fs.writeFileSync(path.join(dir, "test-24.wav"), wav(24, false, i24));
fs.writeFileSync(path.join(dir, "test-f32.wav"), wav(32, true, f32));
fs.writeFileSync(path.join(dir, "test-24.aiff"), aiff());
const enc = encodeFlac(Flac, { sampleRate: SR, channels: CH, bitsPerSample: 24, totalFrames: N, level: 5 });
for (let o = 0; o < i24.length; o += SR * CH) enc.write(i24.subarray(o, Math.min(o + SR * CH, i24.length)).slice());
const out = enc.finish(); const flac = Buffer.concat(out.parts);
fs.writeFileSync(path.join(dir, "test-24.flac"), flac);
// Same file with the SEEKTABLE dropped (as libFLAC's stream encoder would leave it): STREAMINFO becomes the last block.
const si = Buffer.from(flac.subarray(4, 42)); si[0] = 0x80; const stLen = flac.readUIntBE(43, 3);
fs.writeFileSync(path.join(dir, "test-24-noseek.flac"), Buffer.concat([flac.subarray(0, 4), si, flac.subarray(42 + 4 + stLen)]));
console.log(`FLAC ${(flac.length / 1e6).toFixed(1)} MB, md5 ${out.md5}, ${out.seekPoints} seek points`);
try {
  execFileSync("ffmpeg", ["-v", "error", "-y", "-i", path.join(dir, "test-24.wav"), "-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart", path.join(dir, "test-aac256.m4a")]);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-i", path.join(dir, "test-24.wav"), "-c:a", "libopus", "-b:a", "160k", path.join(dir, "test-opus160.webm")]);
  console.log("AAC and Opus made with ffmpeg");
} catch { console.log("no ffmpeg: skipped AAC and Opus test files"); }
console.log("wrote", fs.readdirSync(dir).join(", "));
