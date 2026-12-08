import "client-only";
import { attachmentDisposition } from "@/lib/download-rules";

// Where Download all's zip (#384, ADR 0025) goes: straight to a file the client picks with the File System Access API
// where the browser has it (Chrome, Edge), or through the download worker (public/zip-sw.js) as an ordinary download
// elsewhere (Safari, Firefox). Either way the zip streams to disk chunk by chunk; nothing holds the whole zip in memory.

/** The client closed the Save dialog without choosing a file: not an error, nothing to say. */
export class SaveDismissed extends Error {}

/** This browser couldn't start a streamed download (no worker, a private window, or the download never began). */
export class ZipNotStarted extends Error {}

/**
 * How long the worker path waits for the browser to start reading the download before giving up. Long enough for a
 * browser's own "Allow downloads?" or "Save as" prompt to be answered.
 */
const START_TIMEOUT_MS = 90_000;
/** How long registering the worker and its first answer may take. */
const READY_TIMEOUT_MS = 15_000;

/** Rejects with ZipNotStarted when `p` takes longer than `ms`. */
function within<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ZipNotStarted("the download worker didn't answer")), ms);
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

type SavePicker = (options: {
  suggestedName: string;
  types?: { description: string; accept: Record<string, string[]> }[];
}) => Promise<{ createWritable: () => Promise<WritableStream<Uint8Array> & { abort: (r?: unknown) => Promise<void> }> }>;

/**
 * Opens where the zip will go, then returns a function that writes the chunks there. Ask for the place first (a
 * browser only shows the Save dialog straight after a click), and only then start reading files.
 */
export async function openZipTarget(fileName: string, size: number): Promise<(chunks: AsyncIterable<Uint8Array>, signal: AbortSignal) => Promise<void>> {
  const picker = (window as unknown as { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
  if (picker) {
    let handle;
    try {
      handle = await picker({ suggestedName: fileName, types: [{ description: "Zip archive", accept: { "application/zip": [".zip"] } }] });
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") throw new SaveDismissed();
      throw e;
    }
    const writable = await handle.createWritable();
    return async (chunks) => {
      const writer = writable.getWriter();
      try {
        for await (const c of chunks) {
          await writer.ready;
          await writer.write(c);
        }
        await writer.close();
      } catch (e) {
        // Aborting throws the part-written file away instead of leaving a broken zip on disk.
        await writer.abort(e).catch(() => {});
        throw e;
      }
    };
  }
  return viaWorker(fileName, size);
}

const WORKER = "/zip-sw.js";
const SCOPE = "/zip-download/";

async function viaWorker(fileName: string, size: number) {
  if (!("serviceWorker" in navigator)) throw new ZipNotStarted("no service worker");
  let worker: ServiceWorker;
  try {
    const reg = await within(navigator.serviceWorker.register(WORKER, { scope: SCOPE }), READY_TIMEOUT_MS);
    worker = reg.active ?? (await within(activated(reg), READY_TIMEOUT_MS));
  } catch (e) {
    throw new ZipNotStarted(e instanceof Error ? e.message : "worker");
  }
  const id = crypto.randomUUID();
  const channel = new MessageChannel();
  const ready = new Promise<void>((resolve) => {
    channel.port1.onmessage = () => resolve();
  });
  worker.postMessage({ type: "zip", id, size, disposition: attachmentDisposition(fileName) }, [channel.port2]);
  await within(ready, READY_TIMEOUT_MS);

  return async (chunks: AsyncIterable<Uint8Array>, signal: AbortSignal) => {
    const port = channel.port1;
    const it = chunks[Symbol.asyncIterator]();
    const ping = setInterval(() => worker.postMessage({ type: "ping" }), 5000);
    const frame = document.createElement("iframe");
    frame.hidden = true;
    try {
      await new Promise<void>((resolve, reject) => {
        let finished = false;
        const end = (e?: unknown) => {
          if (finished) return;
          finished = true;
          signal.removeEventListener("abort", onAbort);
          if (e === undefined) resolve();
          else reject(e);
        };
        // The page's own Cancel: the next pull is answered with an error, so the browser marks the download failed.
        const onAbort = () => {
          void it.return?.(undefined);
          end(signal.reason);
        };
        signal.addEventListener("abort", onAbort);
        // A browser that never starts reading the download (it opened the response in the frame, or blocked it) would
        // leave the card at "Saving … 0%": give up after a while and say so.
        let started = false;
        const timeout = setTimeout(() => {
          if (!started) {
            void it.return?.(undefined);
            end(new ZipNotStarted("the download never started"));
          }
        }, START_TIMEOUT_MS);
        port.onmessage = async ({ data }) => {
          started = true;
          clearTimeout(timeout);
          // Given up already (timed out, cancelled, failed): a late pull gets an error, so the browser marks the
          // download failed rather than saving an empty zip.
          if (finished) return port.postMessage({ error: "Stopped" });
          if (data.cancel) {
            void it.return?.(undefined);
            return end(new DOMException("Cancelled in the browser's downloads", "AbortError"));
          }
          if (!data.pull) return;
          if (signal.aborted) return port.postMessage({ error: "Cancelled" });
          try {
            const { done, value } = await it.next();
            if (done) {
              port.postMessage({ done: true });
              end();
            } else port.postMessage({ chunk: value }, [value.buffer]);
          } catch (e) {
            port.postMessage({ error: e instanceof Error ? e.message : "Stopped" });
            end(e);
          }
        };
        frame.src = `${SCOPE}${id}`;
        document.body.append(frame);
      });
    } finally {
      clearInterval(ping);
      // Leave the frame long enough for the browser to hand the download over before it goes.
      setTimeout(() => frame.remove(), 30_000);
    }
  };
}

function activated(reg: ServiceWorkerRegistration): Promise<ServiceWorker> {
  return new Promise((resolve, reject) => {
    const sw = reg.installing ?? reg.waiting;
    if (!sw) return reject(new ZipNotStarted("The download worker didn't start."));
    sw.addEventListener("statechange", () => {
      if (sw.state === "activated") resolve(sw);
      else if (sw.state === "redundant") reject(new ZipNotStarted("The download worker didn't start."));
    });
  });
}
