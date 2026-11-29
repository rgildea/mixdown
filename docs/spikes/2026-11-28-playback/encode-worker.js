// Spike #156: encode a WAV File/Blob to a seekable FLAC in a Worker, reading 2 MB slices (as the upload scanner does).
self.FLAC_SCRIPT_LOCATION = "./vendor/";
importScripts("./vendor/libflac.min.wasm.js", "./flac-writer.js");
const ready = new Promise((r) => (Flac.isReady() ? r() : Flac.on("ready", r)));
self.onmessage = async ({ data: { blob, level = 5 } }) => {
  try {
    await ready;
    const t0 = performance.now();
    const info = MixdownFlac.wavInfo(await blob.slice(0, 65536).arrayBuffer());
    const frameBytes = (info.bits / 8) * info.channels, totalFrames = Math.floor(info.dataBytes / frameBytes);
    const bitsOut = Math.min(info.bits, 24); // float and 32-bit integer become a 24-bit preview
    const preview = info.isFloat || info.bits > 24;
    const enc = MixdownFlac.encodeFlac(Flac, { sampleRate: info.sampleRate, channels: info.channels, bitsPerSample: bitsOut, totalFrames, level });
    const SLICE = 2 * 1024 * 1024 - ((2 * 1024 * 1024) % frameBytes);
    let longest = 0, clipped = 0;
    for (let off = 0; off < totalFrames * frameBytes; off += SLICE) {
      const s0 = performance.now();
      const buf = await blob.slice(info.dataOffset + off, info.dataOffset + Math.min(off + SLICE, totalFrames * frameBytes)).arrayBuffer();
      const r = MixdownFlac.toInt32(new DataView(buf), info.bits, info.isFloat); clipped += r.clipped;
      enc.write(r.pcm);
      longest = Math.max(longest, performance.now() - s0);
    }
    const out = enc.finish();
    self.postMessage({ ms: Math.round(performance.now() - t0), longestSliceMs: Math.round(longest), inBytes: blob.size, outBytes: out.bytes, ratio: +(out.bytes / blob.size).toFixed(3), md5: out.md5, seekPoints: out.seekPoints, preview, clipped, blob: new Blob(out.parts, { type: "audio/flac" }) });
  } catch (e) { self.postMessage({ error: String(e && e.stack || e) }); }
};
