// Upload-processing bench (spike #556). Runs the app's own browser code on a file you pick and times each step.
import { scanAudio } from "@lib/scan-audio";
import { hashFile } from "@lib/hash-file";
import { readHeaderInfo } from "@lib/file-info";
import { blobReader } from "@lib/audio-content";
import { previewChannels, previewSampleRate } from "@lib/preview-copy";
declare const __FLAC_WORKER__: string;
declare const __HASH_WORKER__: string;
declare const __PREVIEW_WORKER__: string;

type Row = { step: string; ms: number | null; note?: string; maxBlockMs?: number };
const out: Row[] = [];
const log = (r: Row) => {
  out.push(r);
  (window as any).onRow?.(r);
};
const workerFrom = (code: string, module = false) =>
  new Worker(URL.createObjectURL(new Blob([code], { type: "text/javascript" })), module ? { type: "module" } : undefined);

/** Longest gap between timer ticks while `fn` runs: how long the page froze at worst. */
async function timed<T>(fn: () => Promise<T>): Promise<{ ms: number; maxBlockMs: number; value: T }> {
  let last = performance.now();
  let maxGap = 0;
  const iv = setInterval(() => {
    const now = performance.now();
    maxGap = Math.max(maxGap, now - last);
    last = now;
  }, 10);
  const t0 = performance.now();
  const value = await fn();
  const ms = performance.now() - t0;
  clearInterval(iv);
  return { ms, maxBlockMs: Math.max(0, Math.round(maxGap - 10)), value };
}

function runWorker(code: string, msg: unknown, transfer: Transferable[] = [], module = false): Promise<any> {
  return new Promise((resolve) => {
    const w = workerFrom(code, module);
    const giveUp = setTimeout(() => {
      w.terminate();
      resolve({ ok: false, error: "no answer after 10 minutes" });
    }, 600000);
    w.onmessage = ({ data }) => {
      if (data?.type === "progress") return;
      clearTimeout(giveUp);
      w.terminate();
      resolve(data);
    };
    w.onerror = (e) => {
      w.terminate();
      resolve({ ok: false, error: e.message || "worker error" });
    };
    w.postMessage(msg, transfer);
  });
}

async function preview(file: Blob, rate: number | null) {
  const sr = previewSampleRate(rate);
  const t0 = performance.now();
  const buf = await new OfflineAudioContext(1, 1, sr).decodeAudioData(await file.arrayBuffer());
  const decodeMs = performance.now() - t0;
  const n = previewChannels(buf.numberOfChannels);
  const samples = Array.from({ length: n }, (_, i) => buf.getChannelData(i).slice());
  const t1 = performance.now();
  const r = await runWorker(__PREVIEW_WORKER__, { channels: samples, sampleRate: buf.sampleRate }, samples.map((s) => s.buffer));
  return { decodeMs, encodeMs: performance.now() - t1, r };
}

export async function run(file: File) {
  out.length = 0;
  const ext = (file.name.split(".").pop() || "").toLowerCase() as any;
  const mb = file.size / 1048576;
  log({ step: `file: ${file.name}, ${mb.toFixed(1)} MB`, ms: null, note: navigator.userAgent });

  // The first touch of a file can wait on the device (a cloud-synced or external disk); keep that out of our steps.
  const o = await timed(() => file.slice(0, 1).arrayBuffer());
  log({ step: "opening the file (first read, the device's own wait)", ms: o.ms, maxBlockMs: o.maxBlockMs });

  const h = await timed(() => readHeaderInfo(ext, blobReader(file)));
  const info: any = h.value;
  log({ step: "file info (#505)", ms: h.ms, maxBlockMs: h.maxBlockMs });

  const a = await timed(() => hashFile(file));
  log({ step: "SHA-256, app's JS hasher, main thread", ms: a.ms, maxBlockMs: a.maxBlockMs, note: `${(mb / (a.ms / 1000)).toFixed(0)} MB/s` });

  const hw = await timed(() => runWorker(__HASH_WORKER__, { file }));
  log({ step: "SHA-256, same hasher in a Worker", ms: hw.ms, maxBlockMs: hw.maxBlockMs });

  try {
    const c = await timed(async () => crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
    log({ step: "SHA-256, Web Crypto (whole file in memory)", ms: c.ms, maxBlockMs: c.maxBlockMs, note: `${(mb / (c.ms / 1000)).toFixed(0)} MB/s` });
  } catch (e) {
    log({ step: "SHA-256, Web Crypto", ms: null, note: String(e) });
  }

  const s = await timed(() => scanAudio(file));
  log({ step: "waveform + loudness + stats scan (ADR 0010), main thread", ms: s.ms, maxBlockMs: s.maxBlockMs, note: s.value ? "ok" : "no waveform" });

  let previewSource: Blob = file;
  if (ext === "aif" || ext === "aiff") {
    const f = await timed(() => runWorker(__FLAC_WORKER__, { file }));
    log({ step: "AIFF FLAC copy (ADR 0021), Worker", ms: f.ms, maxBlockMs: f.maxBlockMs, note: f.value.ok ? `${(f.value.size / 1048576).toFixed(1)} MB` : f.value.error ?? "failed" });
    if (f.value.blob) previewSource = f.value.blob;
  }

  try {
    const p = await timed(() => preview(previewSource, info?.sampleRate ?? null));
    const pr = p.value.r;
    log({ step: "#455 preview: decode", ms: p.value.decodeMs, maxBlockMs: p.maxBlockMs });
    log({ step: "#455 preview: encode in Worker", ms: p.value.encodeMs, note: pr.ok ? `${pr.codec}, ${(pr.size / 1048576).toFixed(1)} MB` : `failed: ${pr.reason ?? pr.error}${pr.detail ? " (" + pr.detail + ")" : ""}${pr.support ? " [" + pr.support + "]" : ""}` });
  } catch (e) {
    log({ step: "#455 preview", ms: null, note: `failed: ${e}` });
  }

  // As the app runs it today: scan, hash (and AIFF copy) at once; the upload starts when hash (and copy) are done.
  const all = await timed(async () => {
    const t0 = performance.now();
    const scan = scanAudio(file).then(() => performance.now() - t0);
    const hash = hashFile(file).then(() => performance.now() - t0);
    const copy = ext === "aif" || ext === "aiff" ? runWorker(__FLAC_WORKER__, { file }).then(() => performance.now() - t0) : Promise.resolve(0);
    const [sMs, hMs, cMs] = await Promise.all([scan, hash, copy]);
    return { sMs, hMs, cMs };
  });
  log({ step: "today's upload, all at once: upload can start after", ms: Math.max(all.value.hMs, all.value.cMs), maxBlockMs: all.maxBlockMs });
  log({ step: "today's upload, all at once: everything done", ms: all.ms });
  return out;
}
(window as any).bench = run;
