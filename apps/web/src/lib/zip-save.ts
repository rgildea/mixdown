import "client-only";
import { attachmentDisposition } from "@/lib/download-rules";

// Where Download all's zip (#384, ADR 0025) goes: straight to a file the client picks with the File System Access API
// where the browser has it (Chrome, Edge), or through the download worker (public/zip-sw.js) as an ordinary download
// elsewhere (Safari, Firefox). Either way the zip streams to disk chunk by chunk; nothing holds the whole zip in memory.

/** The client closed the Save dialog without choosing a file: not an error, nothing to say. */
export class SaveDismissed extends Error {}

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
  if (!("serviceWorker" in navigator)) throw new Error("This browser can't save a zip. Take the files one at a time below.");
  const reg = await navigator.serviceWorker.register(WORKER, { scope: SCOPE });
  const worker = reg.active ?? (await activated(reg));
  const id = crypto.randomUUID();
  const channel = new MessageChannel();
  const ready = new Promise<void>((resolve) => {
    channel.port1.onmessage = () => resolve();
  });
  worker.postMessage({ type: "zip", id, size, disposition: attachmentDisposition(fileName) }, [channel.port2]);
  await ready;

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
        port.onmessage = async ({ data }) => {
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
    if (!sw) return reject(new Error("The download worker didn't start. Reload and try again."));
    sw.addEventListener("statechange", () => {
      if (sw.state === "activated") resolve(sw);
      else if (sw.state === "redundant") reject(new Error("The download worker didn't start. Reload and try again."));
    });
  });
}
