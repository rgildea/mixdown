import "client-only";
import { isRawAac, keptFrames } from "@/lib/gapless-rules";

/** A file that won't be decoded for a gapless join (raw AAC, ADR 0029 point 4): its joins fall back to play-on. */
export class NotDecodable extends Error {}

/** A fetch refused by storage: its signed URL expired, or access was taken away. The caller signs again once. */
export class Refused extends Error {}

/**
 * Fetches a signed file whole and decodes it in `context` (#658), cut to `durationMs` if the browser left encoder
 * padding in (ADR 0029 point 3). The bytes are dropped once decoded: only the decoded copy is kept, in memory.
 */
export async function fetchDecoded(context: BaseAudioContext, url: string, durationMs: number | null, signal: AbortSignal): Promise<AudioBuffer> {
  const res = await fetch(url, { mode: "cors", signal });
  if (res.status === 403) throw new Refused(`decode fetch: ${res.status}`);
  if (!res.ok) throw new Error(`decode fetch: ${res.status}`);
  const bytes = await res.arrayBuffer();
  if (isRawAac(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 64 * 1024)))) throw new NotDecodable("raw AAC");
  const decoded = await context.decodeAudioData(bytes);
  signal.throwIfAborted();
  const frames = keptFrames(decoded.length, decoded.sampleRate, durationMs);
  if (frames === decoded.length) return decoded;
  const cut = context.createBuffer(decoded.numberOfChannels, frames, decoded.sampleRate);
  for (let c = 0; c < decoded.numberOfChannels; c++) cut.copyToChannel(decoded.getChannelData(c).subarray(0, frames), c);
  return cut;
}

/**
 * The audio thread's side of the hand-over's tap, as source text (as the meter's, so no bundler has to know about
 * worklets): it keeps the last 8,192 frames of the element's first channel and, when asked, posts them with the context
 * frame of the last one.
 */
const TAP_SOURCE = `
class MixdownHandoverTap extends AudioWorkletProcessor {
  constructor() {
    super(); this.ring = new Float32Array(8192); this.n = 0; this.end = -1;
    this.port.onmessage = () => {
      const r = this.ring, i = this.n % r.length;
      const out = new Float32Array(r.length); out.set(r.subarray(i)); out.set(r.subarray(0, i), r.length - i);
      this.port.postMessage({ data: out, endFrame: this.end, filled: Math.min(this.n, r.length) }, [out.buffer]);
    };
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) { for (let k = 0; k < ch.length; k++) this.ring[this.n++ % this.ring.length] = ch[k]; this.end = currentFrame + ch.length - 1; }
    return true;
  }
}
registerProcessor("mixdown-handover-tap", MixdownHandoverTap);
`;

const loaded = new WeakMap<BaseAudioContext, Promise<void>>();
function loadTap(context: AudioContext) {
  let p = loaded.get(context);
  if (!p) {
    const url = URL.createObjectURL(new Blob([TAP_SOURCE], { type: "text/javascript" }));
    p = context.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
    loaded.set(context, p);
  }
  return p;
}

/** What the element just played: its latest frames (oldest first) and the context frame the last one came out on. */
export type Heard = { data: Float32Array; endFrame: number; filled: number };

/** A tap on an element's audio for the hand-over (spike #609): `read()` returns what it played last. */
export type Tap = { read(): Promise<Heard>; close(): void };

/** Taps `source` (an element's, before its fade). Rejects where worklets are missing (an insecure page): no hand-over. */
export async function tapSource(context: AudioContext, source: AudioNode): Promise<Tap> {
  if (!context.audioWorklet) throw new Error("no AudioWorklet");
  await loadTap(context);
  const node = new AudioWorkletNode(context, "mixdown-handover-tap", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
  // Silent, but connected so every browser keeps pulling it.
  const sink = context.createGain();
  sink.gain.value = 0;
  source.connect(node);
  node.connect(sink).connect(context.destination);
  return {
    read: () =>
      new Promise<Heard>((resolve) => {
        node.port.onmessage = (e: MessageEvent<Heard>) => resolve(e.data);
        node.port.postMessage("read");
      }),
    close() {
      node.port.onmessage = null;
      try {
        source.disconnect(node);
      } catch {}
      node.disconnect();
      sink.disconnect();
    },
  };
}
