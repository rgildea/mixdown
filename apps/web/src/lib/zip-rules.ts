// Download all as one zip (#384, ADR 0025): the zip is built in the client's browser from presigned GETs, one stored
// (uncompressed) entry per delivered file, bytes unchanged, streamed to disk. Audio barely compresses, so storing keeps
// it fast and lets the zip's exact size be known before the first byte (the browser can show real progress). ZIP64
// records are added only where a size or offset needs them (past 4 GB), so a small zip stays a plain one. Each entry's
// CRC-32 is computed while its bytes stream through, and written after them in a data descriptor (general purpose flag
// bit 3), so nothing is read twice. Pure, so every edge case gets a unit test (unit/zip-rules.spec.ts); the streaming
// itself is zip-writer.ts.
//
// Format: PKWARE APPNOTE.TXT 6.3.x (local header 4.3.7, data descriptor 4.3.9, central directory 4.3.12, ZIP64 4.3.14 to
// 4.3.16 and extra field 4.5.3, end of central directory 4.3.16).

/** Above this, a size or offset doesn't fit a 32-bit field and the entry or archive needs ZIP64. */
export const MAX32 = 0xffffffff;
/** Above this many entries the end record needs ZIP64. */
export const MAX16 = 0xffff;

const FLAGS = 0x0808; // bit 3: CRC and sizes follow in a data descriptor; bit 11: names are UTF-8
const STORED = 0;
const VERSION_ZIP64 = 45; // 4.5: needed to extract an archive with ZIP64 records
const VERSION_PLAIN = 20; // 2.0: needed for data descriptors
const MADE_BY = (3 << 8) | 45; // Unix, spec 4.5 (so external attributes carry a file mode)
const FILE_MODE = 0o100644 << 16; // a regular file, rw-r--r--

// ---------------------------------------------------------------------------------------------------------------------
// Names

/**
 * The zip's own file name: the project's title, with what file systems refuse (`/ \ : * ? " < > |`) dropped, control
 * characters as spaces, spaces collapsed, and trailing dots and spaces trimmed (Windows drops them silently); an empty
 * result falls back to "Delivery". The download headers keep it safe beyond that (download-rules.ts).
 */
export function zipFileName(projectTitle: string): string {
  const base = projectTitle
    .toWellFormed()
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/[/\\:*?"<>|]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "");
  return `${base || "Delivery"}.zip`;
}

/**
 * The name one file gets inside the zip: the name it was released with, kept exactly but for what could point outside
 * the folder it's unzipped into. Path separators and control characters become `_`, and a name of only dots ("." or
 * "..") becomes `_`, so every entry is a plain file at the top level. An empty name becomes "file".
 */
export function entryName(fileName: string): string {
  const n = fileName.toWellFormed().replace(/[\u0000-\u001f\u007f/\\]/g, "_");
  if (n === "") return "file";
  return /^\.+$/.test(n) ? "_" : n;
}

/** "mix.wav" -> "mix (2).wav"; a name with no extension (or only a leading dot) gets the suffix at the end. */
export function numbered(name: string, n: number): string {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return `${name} (${n})`;
  return `${name.slice(0, dot)} (${n})${name.slice(dot)}`;
}

/**
 * The entry name for each file, in order: each file's entryName(), and when two would clash (ignoring case, as macOS
 * and Windows do when unzipping), the later one gets " (2)", " (3)"… before its extension, skipping any number another
 * file already uses.
 */
export function entryNames(fileNames: readonly string[]): string[] {
  const taken = new Set<string>();
  const wanted = fileNames.map(entryName);
  const all = new Set(wanted.map((n) => n.toLowerCase()));
  return wanted.map((name) => {
    let out = name;
    for (let i = 2; taken.has(out.toLowerCase()) || (out !== name && all.has(out.toLowerCase())); i++) out = numbered(name, i);
    taken.add(out.toLowerCase());
    return out;
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// CRC-32 (ISO 3309 / ITU-T V.42, the zip one), table-driven and incremental

const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** The CRC-32 so far after `bytes`; start from 0 and feed chunks in order. */
export function crc32(bytes: Uint8Array, crc = 0): number {
  let c = ~crc >>> 0;
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

// ---------------------------------------------------------------------------------------------------------------------
// Records

/** The MS-DOS date and time a zip stores (local time, 2-second steps, 1980 to 2107). */
export function dosDateTime(d: Date): { date: number; time: number } {
  const year = Math.min(Math.max(d.getFullYear(), 1980), 2107);
  return {
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
  };
}

const utf8 = new TextEncoder();

class Bytes {
  private readonly buf: Uint8Array;
  private readonly view: DataView;
  private at = 0;
  constructor(size: number) {
    this.buf = new Uint8Array(size);
    this.view = new DataView(this.buf.buffer);
  }
  u16(v: number) {
    this.view.setUint16(this.at, v, true);
    this.at += 2;
    return this;
  }
  u32(v: number) {
    this.view.setUint32(this.at, v >>> 0, true);
    this.at += 4;
    return this;
  }
  u64(v: number) {
    this.view.setBigUint64(this.at, BigInt(v), true);
    this.at += 8;
    return this;
  }
  bytes(b: Uint8Array) {
    this.buf.set(b, this.at);
    this.at += b.length;
    return this;
  }
  done(): Uint8Array {
    if (this.at !== this.buf.length) throw new Error(`zip record: wrote ${this.at} of ${this.buf.length} bytes`);
    return this.buf;
  }
}

/** One file going into the zip: its entry name and its exact size, known before any byte is read. */
export type ZipEntry = { name: string; size: number };

/** Where each entry sits, and the archive's total size, so the size is known before the first byte. */
export type ZipLayout = {
  entries: { name: Uint8Array; size: number; offset: number; zip64: boolean }[];
  centralOffset: number;
  centralSize: number;
  zip64End: boolean;
  total: number;
};

/** Options for tests: force ZIP64 records on small files, which every reader must still accept. */
export type ZipOptions = { forceZip64?: boolean };

const localSize = (name: Uint8Array, zip64: boolean) => 30 + name.length + (zip64 ? 20 : 0);
const descriptorSize = (zip64: boolean) => (zip64 ? 24 : 16);
const centralExtra = (size: number, offset: number, force: boolean) => {
  const big = force || size >= MAX32;
  const far = force || offset >= MAX32;
  return (big ? 16 : 0) + (far ? 8 : 0);
};
const centralSize = (name: Uint8Array, size: number, offset: number, force: boolean) => {
  const extra = centralExtra(size, offset, force);
  return 46 + name.length + (extra ? 4 + extra : 0);
};

/** Lays the archive out: each entry's offset, where the central directory goes, whether ZIP64 ends it, the total. */
export function zipLayout(files: readonly ZipEntry[], opts: ZipOptions = {}): ZipLayout {
  const force = opts.forceZip64 ?? false;
  let offset = 0;
  const entries = files.map((f) => {
    if (!Number.isSafeInteger(f.size) || f.size < 0) throw new Error(`zip: bad size for ${f.name}`);
    const name = utf8.encode(f.name);
    if (name.length > MAX16) throw new Error(`zip: name too long: ${f.name}`);
    const zip64 = force || f.size >= MAX32;
    const e = { name, size: f.size, offset, zip64 };
    offset += localSize(name, zip64) + f.size + descriptorSize(zip64);
    return e;
  });
  const centralOffset = offset;
  const central = entries.reduce((n, e) => n + centralSize(e.name, e.size, e.offset, force), 0);
  const zip64End = force || entries.length >= MAX16 || centralOffset >= MAX32 || central >= MAX32;
  const total = centralOffset + central + (zip64End ? 56 + 20 : 0) + 22;
  return { entries, centralOffset, centralSize: central, zip64End, total };
}

type LaidOut = ZipLayout["entries"][number];

/**
 * The local file header that goes before an entry's bytes. CRC and sizes are zero here (flag bit 3: they follow in the
 * data descriptor); a ZIP64 entry carries a ZIP64 extra field with zero sizes, as readers expect when bit 3 is set.
 */
export function localHeader(e: LaidOut, when: Date): Uint8Array {
  const { date, time } = dosDateTime(when);
  const b = new Bytes(localSize(e.name, e.zip64))
    .u32(0x04034b50)
    .u16(e.zip64 ? VERSION_ZIP64 : VERSION_PLAIN)
    .u16(FLAGS)
    .u16(STORED)
    .u16(time)
    .u16(date)
    .u32(0)
    .u32(e.zip64 ? MAX32 : 0)
    .u32(e.zip64 ? MAX32 : 0)
    .u16(e.name.length)
    .u16(e.zip64 ? 20 : 0)
    .bytes(e.name);
  if (e.zip64) b.u16(0x0001).u16(16).u64(0).u64(0);
  return b.done();
}

/** The data descriptor after an entry's bytes: its CRC-32 and sizes (8-byte sizes for a ZIP64 entry). */
export function dataDescriptor(e: LaidOut, crc: number): Uint8Array {
  const b = new Bytes(descriptorSize(e.zip64)).u32(0x08074b50).u32(crc);
  return (e.zip64 ? b.u64(e.size).u64(e.size) : b.u32(e.size).u32(e.size)).done();
}

/** The central directory and end records, once every entry's CRC is known (crcs in entry order). */
export function zipEnd(layout: ZipLayout, crcs: readonly number[], when: Date, opts: ZipOptions = {}): Uint8Array {
  if (crcs.length !== layout.entries.length) throw new Error("zip: a CRC for every entry");
  const force = opts.forceZip64 ?? false;
  const { date, time } = dosDateTime(when);
  const out = new Bytes(layout.total - layout.centralOffset);
  layout.entries.forEach((e, i) => {
    const big = force || e.size >= MAX32;
    const far = force || e.offset >= MAX32;
    const extra = centralExtra(e.size, e.offset, force);
    out
      .u32(0x02014b50)
      .u16(MADE_BY)
      .u16(e.zip64 || extra ? VERSION_ZIP64 : VERSION_PLAIN)
      .u16(FLAGS)
      .u16(STORED)
      .u16(time)
      .u16(date)
      .u32(crcs[i])
      .u32(big ? MAX32 : e.size)
      .u32(big ? MAX32 : e.size)
      .u16(e.name.length)
      .u16(extra ? 4 + extra : 0)
      .u16(0) // comment
      .u16(0) // disk
      .u16(0) // internal attributes
      .u32(FILE_MODE)
      .u32(far ? MAX32 : e.offset)
      .bytes(e.name);
    if (extra) {
      out.u16(0x0001).u16(extra);
      if (big) out.u64(e.size).u64(e.size);
      if (far) out.u64(e.offset);
    }
  });
  const n = layout.entries.length;
  if (layout.zip64End) {
    const at = layout.centralOffset + layout.centralSize;
    out
      .u32(0x06064b50)
      .u64(44)
      .u16(MADE_BY)
      .u16(VERSION_ZIP64)
      .u32(0)
      .u32(0)
      .u64(n)
      .u64(n)
      .u64(layout.centralSize)
      .u64(layout.centralOffset);
    out.u32(0x07064b50).u32(0).u64(at).u32(1);
  }
  out
    .u32(0x06054b50)
    .u16(0)
    .u16(0)
    .u16(layout.zip64End ? MAX16 : n)
    .u16(layout.zip64End ? MAX16 : n)
    .u32(layout.zip64End ? MAX32 : layout.centralSize)
    .u32(layout.zip64End ? MAX32 : layout.centralOffset)
    .u16(0);
  return out.done();
}

// ---------------------------------------------------------------------------------------------------------------------
// What the Files card says (mockups 384-progress, 384-done, 384-stopped)

/** "3 of 7 files · 14 MB of 30 MB" while it runs (entry is 0-based: the file being written). */
export function zipProgressLine(entry: number, count: number, written: number, total: number, size: (n: number) => string): string {
  return `${Math.min(entry + 1, count)} of ${count} ${count === 1 ? "file" : "files"} · ${size(written)} of ${size(total)}`;
}

/** Why a zip stopped, as a few words after "the zip stopped at file 4 of 7 (name): ". */
export type ZipStop = { kind: "refused"; message: string } | { kind: "network" } | { kind: "short" } | { kind: "disk" } | { kind: "start" };

/** When the zip couldn't start in this browser at all (no file was read): the files one at a time still work. */
export const ZIP_NOT_STARTED = "This browser couldn't save a zip. Take the files one at a time below.";

/**
 * The stopped line (mockup 384-stopped). A refusal from the download route (withdrawn, unpaid, a revoked link) is the
 * route's own sentence, so it reads the same as a single download's; the rest name what went wrong in plain words.
 * Nothing is kept either way: the part-written zip is thrown away (Chrome, Edge) or marked failed (Safari, Firefox).
 */
export function zipStoppedLine(entry: number, count: number, fileName: string, why: ZipStop): string {
  if (why.kind === "start") return ZIP_NOT_STARTED;
  const at = `The zip stopped at file ${entry + 1} of ${count} (${fileName})`;
  if (why.kind === "refused") return `${at}: ${why.message.replace(/\.$/, "")}. Nothing was saved.`;
  const reasons: Record<"network" | "short" | "disk", string> = {
    network: "the connection dropped",
    short: "the file didn't arrive whole",
    disk: "your computer couldn't save it",
  };
  const reason = reasons[why.kind];
  return `${at}: ${reason}. Nothing was saved. Try again, or take the files one at a time below.`;
}
