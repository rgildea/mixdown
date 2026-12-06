import { hashFile } from "@lib/hash-file";
const g = self as any;
g.onmessage = async ({ data }: MessageEvent<{ file: Blob }>) => {
  const t0 = performance.now();
  const h = await hashFile(data.file);
  g.postMessage({ ms: performance.now() - t0, h });
};
