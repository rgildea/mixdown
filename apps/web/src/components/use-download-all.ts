import "client-only";
import { useRef, useState } from "react";
import type { ClientFile } from "@/lib/delivery-rules";
import { openZipTarget, SaveDismissed, ZipNotStarted } from "@/lib/zip-save";
import { zipChunks, zipSize, ZipSizeError, type ZipSource } from "@/lib/zip-writer";
import { entryNames, zipFileName, type ZipStop } from "@/lib/zip-rules";

// Download all (#384, ADR 0025; mockups 384-progress, 384-done, 384-stopped): the Files card's files as one zip, built
// here from each file's presigned GET and streamed to disk (zip-save.ts). Each file's link comes from the same route
// as its own Download button, asked for only when the file's turn comes, so every link is checked and logged by
// download_delivery_item as before, and a long zip never outlives a short-lived link.

export type DownloadAllState =
  | { kind: "idle" }
  | { kind: "running"; zipName: string; count: number; entry: number; written: number; total: number }
  | { kind: "done"; zipName: string; count: number; total: number }
  | { kind: "stopped"; count: number; entry: number; fileName: string; why: ZipStop };

class Refused extends Error {}

/** The download route's signed URL for one delivered file of a zip (logged as part of it), or its refusal. */
async function signedUrl(itemId: string, zipId: string, signal: AbortSignal): Promise<string> {
  const res = await fetch(`/api/deliveries/items/${itemId}/download?zip=${zipId}`, { cache: "no-store", signal });
  // A page that isn't the route's JSON (a proxy's error page, a 5xx) is the server's trouble, not the computer's.
  const r = (await res.json().catch(() => {
    throw new TypeError(`the server answered ${res.status}`);
  })) as { url: string } | { error: string };
  if ("url" in r) return r.url;
  throw new Refused(r.error);
}

export function useDownloadAll(files: readonly ClientFile[], projectTitle: string) {
  const [state, setState] = useState<DownloadAllState>({ kind: "idle" });
  const abort = useRef<AbortController | null>(null);

  async function start() {
    if (abort.current) return;
    const zipName = zipFileName(projectTitle);
    const names = entryNames(files.map((f) => f.fileName));
    const ac = new AbortController();
    const zipId = crypto.randomUUID(); // groups this zip's rows in the delivery log (#360, mockup 384-log-A)
    let entry = 0;
    let opened = false;
    const sources: ZipSource[] = files.map((f, i) => ({
      name: names[i],
      size: f.sizeBytes,
      open: async (signal) => {
        entry = i;
        opened = true;
        const res = await fetch(await signedUrl(f.id, zipId, signal), { signal, cache: "no-store" });
        if (!res.ok || !res.body) throw new TypeError(`storage answered ${res.status}`);
        return res.body;
      },
    }));
    const total = zipSize(sources);
    abort.current = ac;
    try {
      // The Save dialog first: a browser only shows it straight after the click.
      const save = await openZipTarget(zipName, total);
      setState({ kind: "running", zipName, count: files.length, entry: 0, written: 0, total });
      let last = 0;
      const chunks = zipChunks(sources, {
        signal: ac.signal,
        onProgress: (p) => {
          const now = performance.now();
          if (now - last < 200 && p.written < p.total) return;
          last = now;
          setState({ kind: "running", zipName, count: files.length, ...p });
        },
      });
      await save(chunks, ac.signal);
      setState({ kind: "done", zipName, count: files.length, total });
    } catch (e) {
      if (e instanceof SaveDismissed || ac.signal.aborted || (e instanceof DOMException && e.name === "AbortError")) {
        setState({ kind: "idle" });
      } else {
        const why: ZipStop =
          e instanceof ZipNotStarted || (!opened && !(e instanceof Refused) && !(e instanceof TypeError))
            ? { kind: "start" }
            : e instanceof Refused
            ? { kind: "refused", message: e.message }
            : e instanceof ZipSizeError
              ? { kind: "short" }
              : e instanceof TypeError
                ? { kind: "network" }
                : { kind: "disk" };
        if (why.kind === "disk" || why.kind === "start") console.error("Download all:", e);
        setState({ kind: "stopped", count: files.length, entry, fileName: files[entry]?.fileName ?? "", why });
      }
    } finally {
      abort.current = null;
    }
  }

  function cancel() {
    abort.current?.abort(new DOMException("Cancelled", "AbortError"));
  }

  return { state, start, cancel };
}
