// Download all's save path for browsers without the File System Access API (Safari, Firefox; #384, ADR 0025): the page
// builds the zip itself (src/lib/zip-writer.ts) and this worker turns its chunks into an ordinary download, so the zip
// streams to disk instead of filling memory. Scoped to /zip-download/ only: it never sees any other request.
//
// The page posts { id, size, disposition } with a MessagePort, then opens /zip-download/<id> in a hidden frame. The
// response pulls each chunk from the page over the port ({ pull } out; { chunk } | { done } | { error } back), so the
// page builds no faster than the browser writes. Cancelling the download in the browser's own list tells the page
// ({ cancel }). The page pings every few seconds while a zip runs, which keeps this worker from being stopped as idle.

const pending = new Map();

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || data.type !== "zip" || !event.ports[0]) return; // a keep-alive ping needs no answer
  pending.set(data.id, { size: data.size, disposition: data.disposition, port: event.ports[0] });
  event.ports[0].postMessage({ ready: true });
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith("/zip-download/")) return;
  const id = url.pathname.slice("/zip-download/".length);
  const zip = pending.get(id);
  if (!zip) return; // unknown or already taken: the network answers (a 404 page)
  pending.delete(id);
  const { port } = zip;
  let waiting = null;
  port.onmessage = ({ data }) => {
    const w = waiting;
    waiting = null;
    if (w) w(data);
  };
  const next = () =>
    new Promise((resolve) => {
      waiting = resolve;
      port.postMessage({ pull: true });
    });
  const body = new ReadableStream({
    async pull(controller) {
      const data = await next();
      if (data.chunk) controller.enqueue(data.chunk);
      else if (data.done) {
        controller.close();
        port.close();
      } else {
        controller.error(new Error(data.error || "Stopped"));
        port.close();
      }
    },
    cancel() {
      port.postMessage({ cancel: true });
      port.close();
    },
  });
  event.respondWith(
    new Response(body, {
      headers: {
        "content-type": "application/zip",
        "content-length": String(zip.size),
        "content-disposition": zip.disposition,
        "cache-control": "no-store",
      },
    }),
  );
});
