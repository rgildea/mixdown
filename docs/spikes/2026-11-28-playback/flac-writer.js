// Spike #156: write a seekable, verified FLAC from PCM with libflac.js (WASM, MIT).
// Classic script: works in a Web Worker (importScripts) and in Node (require).
//
// libFLAC's *stream* encoder (the only one libflac.js exposes) can't seek back in its output, so it leaves
// the STREAMINFO MD5 as zeros and writes no SEEKTABLE. Browsers then seek by binary search with extra range
// requests (measured: 4 GETs per seek instead of 2). So we keep libFLAC's frames, and write the header
// ourselves: STREAMINFO with the real MD5, then a SEEKTABLE with one point every `seekEverySec` seconds (default 0.25 s: Chromium seeks to the point before
// the target and downloads forward from it, so 10 s points made seeks 3x slower than none; measured in results/).
// The MD5 is libFLAC's MD5 of the *input PCM*: comparing it with an MD5 of the original's PCM (computed by the
// upload scanner) proves the copy decodes to exactly the uploaded samples.
(function (root) {
  function encodeFlac(Flac, opts) {
    const { sampleRate, channels, bitsPerSample, totalFrames, level = 5, seekEverySec = 0.25 } = opts;
    const enc = Flac.create_libflac_encoder(sampleRate, channels, bitsPerSample, level, totalFrames, false, 0);
    if (!enc) throw new Error("create_libflac_encoder failed");
    const header = [], frames = [], seek = [];
    let audioBytes = 0, md5 = null, blocksize = 0, nextSeekSample = 0, samplesSoFar = 0;
    const status = Flac.init_encoder_stream(
      enc,
      (data, n, samples) => {
        const chunk = data.slice(0, n);
        if (samples === 0 && frames.length === 0) { header.push(chunk); return; } // fLaC + metadata blocks
        if (samples > 0) {
          if (!blocksize) blocksize = samples;
          if (samplesSoFar >= nextSeekSample) { seek.push([samplesSoFar, audioBytes, samples]); nextSeekSample += seekEverySec * sampleRate; }
          samplesSoFar += samples;
        }
        frames.push(chunk); audioBytes += n;
      },
      (meta) => { if (meta && meta.md5sum) md5 = meta.md5sum; },
    );
    if (status !== 0) throw new Error("init_encoder_stream failed: " + status);
    return {
      /** Interleaved Int32Array of whole frames (samples per channel = pcm.length / channels). */
      write(pcm) {
        if (!Flac.FLAC__stream_encoder_process_interleaved(enc, pcm, pcm.length / channels)) throw new Error("FLAC encode failed, state " + Flac.FLAC__stream_encoder_get_state(enc));
      },
      /** Returns { parts: Uint8Array[] (the whole file, in order), bytes, md5 (hex of input PCM), seekPoints }. */
      finish() {
        Flac.FLAC__stream_encoder_finish(enc); Flac.FLAC__stream_encoder_delete(enc);
        const head = concat(header);
        if (String.fromCharCode(head[0], head[1], head[2], head[3]) !== "fLaC") throw new Error("no fLaC marker");
        const streaminfo = head.slice(4, 4 + 4 + 34); // first block is always STREAMINFO (34 bytes)
        streaminfo[0] = 0; // type 0, not last
        if (md5) for (let i = 0; i < 16; i++) streaminfo[4 + 18 + i] = parseInt(md5.substr(i * 2, 2), 16);
        const st = new Uint8Array(4 + seek.length * 18);
        st[0] = 0x80 | 3; // last block, SEEKTABLE
        const len = seek.length * 18; st[1] = len >> 16; st[2] = (len >> 8) & 255; st[3] = len & 255;
        const v = new DataView(st.buffer);
        seek.forEach(([sample, offset, n], i) => { const o = 4 + i * 18; v.setBigUint64(o, BigInt(sample)); v.setBigUint64(o + 8, BigInt(offset)); v.setUint16(o + 16, n); });
        const parts = [new Uint8Array([0x66, 0x4c, 0x61, 0x43]), streaminfo, st, ...frames];
        return { parts, bytes: parts.reduce((s, p) => s + p.length, 0), md5, seekPoints: seek.length };
      },
    };
  }
  function concat(chunks) { const out = new Uint8Array(chunks.reduce((s, c) => s + c.length, 0)); let o = 0; for (const c of chunks) { out.set(c, o); o += c.length; } return out; }

  /** PCM sample bytes -> Int32Array for libFLAC. Float and 32-bit integer input is quantized to 24-bit: round to nearest,
   *  no dither, clip at full scale (counted). 8/16/24-bit integer passes through unchanged (lossless). */
  function toInt32(view, bits, isFloat) {
    const bytes = bits / 8, n = view.byteLength / bytes, out = new Int32Array(n); let clipped = 0;
    if (isFloat && bits === 32) for (let k = 0; k < n; k++) { let x = Math.round(view.getFloat32(k * 4, true) * 8388608); if (x > 8388607) { x = 8388607; clipped++; } else if (x < -8388608) { x = -8388608; clipped++; } out[k] = x; }
    else if (isFloat && bits === 64) for (let k = 0; k < n; k++) { let x = Math.round(view.getFloat64(k * 8, true) * 8388608); if (x > 8388607) { x = 8388607; clipped++; } else if (x < -8388608) { x = -8388608; clipped++; } out[k] = x; }
    else if (bits === 24) for (let k = 0, b = 0; k < n; k++, b += 3) out[k] = view.getUint8(b) | (view.getUint8(b + 1) << 8) | (view.getInt8(b + 2) << 16);
    else if (bits === 16) for (let k = 0; k < n; k++) out[k] = view.getInt16(k * 2, true);
    else if (bits === 32) for (let k = 0; k < n; k++) { let x = Math.round(view.getInt32(k * 4, true) / 256); if (x > 8388607) { x = 8388607; clipped++; } out[k] = x; } // 32-bit int: a 24-bit preview, like float (ADR 0021)
    else if (bits === 8) for (let k = 0; k < n; k++) out[k] = view.getUint8(k) - 128;
    else throw new Error("unsupported bit depth " + bits);
    return { pcm: out, clipped };
  }

  /** Minimal RIFF walk for the spike (the app's scanner already does this properly). */
  function wavInfo(buf) {
    const v = new DataView(buf); let i = 12, fmt, data;
    while (i + 8 <= buf.byteLength) {
      const id = String.fromCharCode(v.getUint8(i), v.getUint8(i + 1), v.getUint8(i + 2), v.getUint8(i + 3)), len = v.getUint32(i + 4, true);
      if (id === "fmt ") { let tag = v.getUint16(i + 8, true); if (tag === 0xfffe) tag = v.getUint16(i + 8 + 24, true); fmt = { tag, channels: v.getUint16(i + 10, true), sampleRate: v.getUint32(i + 12, true), bits: v.getUint16(i + 22, true) }; }
      if (id === "data") { data = { dataOffset: i + 8, dataBytes: len }; break; }
      i += 8 + len + (len & 1);
    }
    return { ...fmt, ...data, isFloat: fmt.tag === 3 };
  }

  const api = { encodeFlac, toInt32, wavInfo };
  if (typeof module === "object" && module.exports) module.exports = api; else root.MixdownFlac = api;
})(typeof self !== "undefined" ? self : globalThis);
