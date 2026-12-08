// Download all's zip (#384): the streamed bytes open in a real reader (Python's zipfile, which checks every CRC), byte
// for byte, both as plain records and with ZIP64 forced on (as a zip past 4 GB writes them), and the writer stops on a
// file whose length is off or when cancelled.
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { zipChunks, zipSize, ZipSizeError, type ZipSource } from "../src/lib/zip-writer";
import { entryNames } from "../src/lib/zip-rules";

function streamOf(bytes: Uint8Array, chunk = 7): ReadableStream<Uint8Array> {
  let at = 0;
  return new ReadableStream({
    pull(c) {
      if (at >= bytes.length) return c.close();
      c.enqueue(bytes.slice(at, at + chunk));
      at += chunk;
    },
  });
}

const enc = new TextEncoder();
const random = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 131 + 17) % 256);
const FILES: [string, Uint8Array][] = [
  ["low_tide.wav", random(1000)],
  ["Café – mix.flac", random(333)],
  ["mix.wav", enc.encode("first")],
  ["mix.wav", enc.encode("second")],
  ["empty.txt", new Uint8Array()],
];

function sources(files = FILES, opened: string[] = []): ZipSource[] {
  const names = entryNames(files.map(([n]) => n));
  return files.map(([, bytes], i) => ({
    name: names[i],
    size: bytes.length,
    open: async () => {
      opened.push(names[i]);
      return streamOf(bytes);
    },
  }));
}

async function build(srcs: ZipSource[], opts: Parameters<typeof zipChunks>[1] = {}): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  for await (const c of zipChunks(srcs, opts)) parts.push(c);
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Python's zipfile reads the archive, tests every CRC and returns each entry's name, size and hex bytes. */
function readWithPython(zip: Uint8Array): { name: string; size: number; hex: string; bad: string | null }[] {
  const dir = mkdtempSync(join(tmpdir(), "zip-"));
  const file = join(dir, "out.zip");
  writeFileSync(file, zip);
  const script = `import json, sys, zipfile
z = zipfile.ZipFile(sys.argv[1])
bad = z.testzip()
print(json.dumps([{"name": i.filename, "size": i.file_size, "hex": z.read(i).hex(), "bad": bad} for i in z.infolist()]))`;
  return JSON.parse(execFileSync("python3", ["-I", "-c", script, file], { encoding: "utf8" }));
}

for (const forceZip64 of [false, true]) {
  test(`a real reader opens the zip, every byte and CRC intact${forceZip64 ? " (ZIP64 records)" : ""}`, async () => {
    const opened: string[] = [];
    const srcs = sources(FILES, opened);
    const zip = await build(srcs, { forceZip64 });
    expect(zip.length).toBe(zipSize(srcs, { forceZip64 }));
    const read = readWithPython(zip);
    expect(read.map((r) => r.name)).toEqual(["low_tide.wav", "Café – mix.flac", "mix.wav", "mix (2).wav", "empty.txt"]);
    expect(read.map((r) => r.hex)).toEqual(FILES.map(([, b]) => Buffer.from(b).toString("hex")));
    expect(read.every((r) => r.bad === null)).toBe(true);
    expect(opened).toEqual(read.map((r) => r.name));
  });
}

test("an empty delivery still makes a valid (empty) zip", async () => {
  expect(readWithPython(await build([]))).toEqual([]);
});

test("progress reaches the exact total, entry by entry", async () => {
  const seen: { entry: number; written: number; total: number }[] = [];
  const srcs = sources();
  await build(srcs, { onProgress: (p) => seen.push(p) });
  expect(seen.at(-1)).toEqual({ entry: FILES.length - 1, written: zipSize(srcs), total: zipSize(srcs) });
  expect(seen.map((p) => p.entry)).toEqual([...seen.map((p) => p.entry)].sort((a, b) => a - b));
});

test("files open one at a time, only when their turn comes", async () => {
  const opened: string[] = [];
  const it = zipChunks(sources(FILES, opened));
  await it.next(); // first header
  expect(opened).toEqual(["low_tide.wav"]);
  await it.return(undefined);
});

test("a file shorter or longer than its released size stops the zip", async () => {
  const short: ZipSource[] = [{ name: "a", size: 10, open: async () => streamOf(random(9)) }];
  await expect(build(short)).rejects.toThrow(ZipSizeError);
  const long: ZipSource[] = [{ name: "a", size: 10, open: async () => streamOf(random(11)) }];
  await expect(build(long)).rejects.toMatchObject({ entry: 0, expected: 10, got: 11 });
});

test("cancelling stops the zip and cancels the file being read", async () => {
  const ac = new AbortController();
  let cancelled = false;
  const srcs: ZipSource[] = [
    {
      name: "a",
      size: 100,
      open: async () =>
        new ReadableStream({
          pull(c) {
            c.enqueue(random(10));
          },
          cancel() {
            cancelled = true;
          },
        }),
    },
  ];
  const it = zipChunks(srcs, { signal: ac.signal });
  await it.next();
  await it.next();
  ac.abort(new DOMException("Cancelled", "AbortError"));
  await expect(it.next()).rejects.toThrow("Cancelled");
  expect(cancelled).toBe(true);
});
