// The lossy preview copy (#455, ADR 0025): the pure parts, shared by its Worker and unit-tested in Node. AAC-LC from the
// browser's own WebCodecs encoder goes into a small MP4 written here (one track, one chunk, `moov` first so it starts
// playing before it's all fetched), with an edit list that skips the encoder's priming samples, so the copy's timeline
// lines up with the original's (a switch at the same spot, #159). MP3 is the fallback where AAC can't be encoded.
import type { PreviewCodec } from "./version-rules";

/** 192 kbit/s for both codecs (ADR 0025). */
export const PREVIEW_BITRATE = 192_000;
/** Samples per AAC-LC frame. */
export const AAC_FRAME = 1024;
/** Largest copy the server signs: 192 kbit/s for the longest mix we scan (ADR 0010) is ~35 MB; leave room. */
export const MAX_PREVIEW_BYTES = 100 * 1024 * 1024;

/**
 * The rate the copy is encoded at: 44.1 kHz for a source at 44.1 kHz or a multiple of it (88.2, 176.4), else 48 kHz
 * (AAC and MP3 encoders take only these two at 192 kbit/s). Unknown (a header that doesn't say): 44.1 kHz.
 */
export function previewSampleRate(sourceRate: number | null | undefined): 44100 | 48000 {
  if (!sourceRate || !Number.isFinite(sourceRate)) return 44100;
  return sourceRate % 44100 === 0 ? 44100 : 48000;
}

/** Channels in the copy: mono stays mono, anything wider becomes stereo. */
export const previewChannels = (sourceChannels: number): 1 | 2 => (sourceChannels <= 1 ? 1 : 2);

/**
 * Float32 PCM the browser holds while it makes a copy: the decoded mix in every channel, plus the stereo (or mono) copy
 * handed to the Worker. Capped at 700 MB, about 15 minutes of 48 kHz stereo (the waveform scan's limit is similar,
 * ADR 0010); a longer mix gets no copy rather than risk crashing the tab. A server encode (#451) would lift it.
 */
export const MAX_PREVIEW_PCM_BYTES = 700 * 1024 * 1024;

/** Whether a mix of this length (null: unknown, so try) and channel count fits `MAX_PREVIEW_PCM_BYTES`. */
export function previewFits(durationMs: number | null | undefined, channels: number | null | undefined, rate: number): boolean {
  if (!durationMs || durationMs <= 0) return true;
  const ch = Math.max(1, channels ?? 2);
  const frames = (durationMs / 1000) * rate;
  return frames * (ch + previewChannels(ch)) * 4 <= MAX_PREVIEW_PCM_BYTES;
}

/** How a codec is named on the row, the player and in the database. */
export const PREVIEW_CODEC_NAME: Record<PreviewCodec, string> = { aac: "AAC", mp3: "MP3" };

// ---------- Encoder delay ----------

/**
 * A short, fixed burst the encoder delay is measured on (`measureDelay`): white noise from a seeded generator, so its
 * autocorrelation has one sharp peak whatever the codec does to it, with silence either side.
 */
export function delayProbe(sampleRate: number): Float32Array {
  const out = new Float32Array(Math.round(sampleRate * 0.5));
  let seed = 0x9e3779b9;
  const start = Math.round(sampleRate * 0.1);
  const end = Math.round(sampleRate * 0.3);
  for (let i = start; i < end; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    out[i] = ((seed >>> 0) / 0xffffffff - 0.5) * 0.8;
  }
  return out;
}

/**
 * The lag, 0…maxLag samples, at which `decoded` best matches `source` (normalized cross-correlation over the source's
 * non-silent part). The probe's decoded copy, raw from the decoder, is the source delayed by the codec's priming.
 */
export function measureDelay(source: Float32Array, decoded: Float32Array, maxLag = 4096): number {
  let first = 0;
  while (first < source.length && source[first] === 0) first++;
  let last = source.length - 1;
  while (last > first && source[last] === 0) last--;
  let best = 0;
  let bestScore = -Infinity;
  for (let lag = 0; lag <= maxLag; lag++) {
    let dot = 0;
    let energy = 0;
    for (let i = first; i <= last; i++) {
      const d = decoded[i + lag] ?? 0;
      dot += source[i] * d;
      energy += d * d;
    }
    const score = energy > 0 ? dot / Math.sqrt(energy) : -Infinity;
    if (score > bestScore) {
      bestScore = score;
      best = lag;
    }
  }
  return best;
}

// ---------- MP4 (AAC) ----------

class Writer {
  private cur: number[] = [];
  bytes(b: ArrayLike<number>) {
    for (let i = 0; i < b.length; i++) this.cur.push(b[i]);
    return this;
  }
  u8(n: number) {
    this.cur.push(n & 0xff);
    return this;
  }
  u16(n: number) {
    return this.u8(n >>> 8).u8(n);
  }
  u32(n: number) {
    return this.u16(n >>> 16).u16(n & 0xffff);
  }
  ascii(s: string) {
    for (let i = 0; i < s.length; i++) this.u8(s.charCodeAt(i));
    return this;
  }
  zeros(n: number) {
    for (let i = 0; i < n; i++) this.u8(0);
    return this;
  }
  /** A box: size, type, (version and flags for a full box), then what `body` writes. */
  box(type: string, body: () => void, full?: { version?: number; flags?: number }) {
    const start = this.cur.length;
    this.u32(0).ascii(type);
    if (full) this.u8(full.version ?? 0).u8((full.flags ?? 0) >>> 16).u16((full.flags ?? 0) & 0xffff);
    body();
    const size = this.cur.length - start;
    this.cur[start] = (size >>> 24) & 0xff;
    this.cur[start + 1] = (size >>> 16) & 0xff;
    this.cur[start + 2] = (size >>> 8) & 0xff;
    this.cur[start + 3] = size & 0xff;
    return this;
  }
  done(): Uint8Array {
    return Uint8Array.from(this.cur);
  }
}

const MATRIX = [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000];

/** An MPEG-4 descriptor: tag, then its length in the 4-byte form every muxer reads. */
function descriptor(w: Writer, tag: number, body: Writer) {
  const b = body.done();
  w.u8(tag).u8(0x80 | ((b.length >>> 21) & 0x7f)).u8(0x80 | ((b.length >>> 14) & 0x7f)).u8(0x80 | ((b.length >>> 7) & 0x7f)).u8(b.length & 0x7f);
  w.bytes(b);
}

export type AacTrack = {
  sampleRate: number;
  channels: number;
  /** The encoder's AudioSpecificConfig (WebCodecs' `decoderConfig.description`). */
  config: Uint8Array;
  /** Each encoded AAC frame (1024 samples), in order. */
  frames: readonly Uint8Array[];
  /** Samples at the start the decoder must skip: the encoder's priming. */
  priming: number;
  /** The source's length in samples: what plays after the edit list. */
  samples: number;
  bitrate?: number;
};

/** The `ftyp` and `moov` boxes for `t`, with the media data starting at `dataOffset` in the file. */
function header(t: AacTrack, dataOffset: number): Uint8Array {
  const w = new Writer();
  const mediaDuration = t.frames.length * AAC_FRAME;
  const playable = Math.max(0, Math.min(t.samples, mediaDuration - t.priming));
  const bitrate = t.bitrate ?? PREVIEW_BITRATE;
  w.box("ftyp", () => w.ascii("M4A ").u32(0).ascii("M4A ").ascii("isom").ascii("mp42"));
  w.box("moov", () => {
    w.box("mvhd", () => {
      w.u32(0).u32(0).u32(t.sampleRate).u32(playable).u32(0x00010000).u16(0x0100).zeros(10);
      MATRIX.forEach((m) => w.u32(m));
      w.zeros(24).u32(2);
    }, {});
    w.box("trak", () => {
      w.box("tkhd", () => {
        w.u32(0).u32(0).u32(1).u32(0).u32(playable).zeros(8).u16(0).u16(0).u16(0x0100).u16(0);
        MATRIX.forEach((m) => w.u32(m));
        w.u32(0).u32(0);
      }, { flags: 3 });
      // The edit list: play `playable` samples of the media, starting after the priming.
      w.box("edts", () => {
        w.box("elst", () => w.u32(1).u32(playable).u32(t.priming).u16(1).u16(0), {});
      });
      w.box("mdia", () => {
        w.box("mdhd", () => w.u32(0).u32(0).u32(t.sampleRate).u32(mediaDuration).u16(0x55c4).u16(0), {});
        w.box("hdlr", () => w.u32(0).ascii("soun").zeros(12).ascii("SoundHandler").u8(0), {});
        w.box("minf", () => {
          w.box("smhd", () => w.u16(0).u16(0), {});
          w.box("dinf", () => w.box("dref", () => w.u32(1).box("url ", () => {}, { flags: 1 }), {}));
          w.box("stbl", () => {
            w.box("stsd", () => {
              w.u32(1);
              w.box("mp4a", () => {
                w.zeros(6).u16(1).zeros(8).u16(t.channels).u16(16).u16(0).u16(0).u32(t.sampleRate * 65536);
                w.box("esds", () => {
                  const es = new Writer();
                  es.u16(1).u8(0);
                  const dc = new Writer();
                  dc.u8(0x40).u8(0x15).u8(0).u16(0).u32(bitrate).u32(bitrate);
                  const dsi = new Writer().bytes(t.config);
                  descriptor(dc, 0x05, dsi);
                  descriptor(es, 0x04, dc);
                  descriptor(es, 0x06, new Writer().u8(0x02));
                  descriptor(w, 0x03, es);
                }, {});
              });
            }, {});
            w.box("stts", () => w.u32(1).u32(t.frames.length).u32(AAC_FRAME), {});
            w.box("stsc", () => w.u32(1).u32(1).u32(t.frames.length).u32(1), {});
            w.box("stsz", () => {
              w.u32(0).u32(t.frames.length);
              t.frames.forEach((f) => w.u32(f.length));
            }, {});
            w.box("stco", () => w.u32(1).u32(dataOffset), {});
            // AAC frames decode alone once primed: one roll group of -1 (what other muxers write for AAC-LC).
            w.box("sgpd", () => w.ascii("roll").u32(2).u32(1).u16(0xffff), { version: 1 });
            w.box("sbgp", () => w.ascii("roll").u32(1).u32(t.frames.length).u32(1), {});
          });
        });
      });
    });
  });
  return w.done();
}

/** An `.m4a` file holding `t`: its parts, in order (the header, then `mdat`'s header and every frame). */
export function muxAacMp4(t: AacTrack): Uint8Array[] {
  const dataBytes = t.frames.reduce((n, f) => n + f.length, 0);
  // The header's length doesn't depend on the offset it holds: write it once to measure, once for real.
  const headerLength = header(t, 0).length;
  const head = header(t, headerLength + 8);
  const mdat = new Writer().u32(dataBytes + 8).ascii("mdat").done();
  return [head, mdat, ...t.frames];
}

// ---------- Reading boxes back (tests, and a sanity check before upload) ----------

export type Box = { type: string; start: number; size: number; body: number };

/** The boxes directly inside `bytes[from, to)`. */
export function readBoxes(bytes: Uint8Array, from = 0, to = bytes.length): Box[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: Box[] = [];
  let at = from;
  while (at + 8 <= to) {
    const size = view.getUint32(at);
    if (size < 8 || at + size > to) break;
    out.push({ type: String.fromCharCode(...bytes.subarray(at + 4, at + 8)), start: at, size, body: at + 8 });
    at += size;
  }
  return out;
}

/** The first box along `path` (e.g. `["moov", "trak", "edts", "elst"]`), or null. */
export function findBox(bytes: Uint8Array, path: readonly string[]): Box | null {
  let from = 0;
  let to = bytes.length;
  let found: Box | null = null;
  for (const type of path) {
    found = readBoxes(bytes, from, to).find((b) => b.type === type) ?? null;
    if (!found) return null;
    from = found.body;
    to = found.start + found.size;
  }
  return found;
}

/** Seconds left at `fraction` done after `elapsed` seconds, once it's worth saying (as the AIFF copy's). */
export { secondsLeft } from "./playback-copy";
