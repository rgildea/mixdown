// Extra delivery files (#358, ADR 0025).
import { expect, test } from "@playwright/test";
import {
  capLine,
  checkDeliveryFile,
  deliveryFilePrefix,
  extraFileRows,
  formatSize,
  isDeliveryFileKey,
  MAX_DELIVERY_FILE_BYTES,
  MAX_DELIVERY_FILES_BYTES,
  replacedBytes,
  timeLeft,
  waitingFilesLine,
} from "../src/lib/delivery-file-rules";

const GB = 1024 ** 3;
const project = { workspace_id: "11111111-1111-4111-8111-111111111111", id: "22222222-2222-4222-8222-222222222222" };

test("the caps match the database: 2 GB each (2^31 bytes), 20 GB in all", () => {
  expect(MAX_DELIVERY_FILE_BYTES).toBe(2147483648);
  expect(MAX_DELIVERY_FILES_BYTES).toBe(21474836480);
});

test("formatSize: KB under 1 MB (never 0 KB), MB (one decimal under 10), else GB with one decimal", () => {
  expect(formatSize(0)).toBe("0 KB");
  expect(formatSize(1)).toBe("1 KB");
  expect(formatSize(180 * 1024)).toBe("180 KB");
  expect(formatSize(4.2 * 1024 * 1024)).toBe("4.2 MB");
  expect(formatSize(10 * 1024 * 1024)).toBe("10 MB");
  expect(formatSize(640 * 1024 * 1024)).toBe("640 MB");
  expect(formatSize(1024 ** 3 - 1)).toBe("1024 MB");
  expect(formatSize(1.8 * GB)).toBe("1.8 GB");
  expect(formatSize(20 * GB)).toBe("20.0 GB");
});

test("checkDeliveryFile: any type, not empty, up to 2 GB each", () => {
  expect(checkDeliveryFile({ name: "stems.zip", size: 1 })).toEqual({ ok: true });
  expect(checkDeliveryFile({ name: "no-extension", size: 5 })).toEqual({ ok: true });
  expect(checkDeliveryFile({ name: "credits.pdf", size: MAX_DELIVERY_FILE_BYTES })).toEqual({ ok: true });
  expect(checkDeliveryFile({ name: "all_stems_96k.zip", size: Math.round(2.4 * GB) })).toEqual({
    ok: false,
    error: "all_stems_96k.zip is 2.4 GB. Each file can be up to 2 GB: split it into smaller zips.",
  });
  expect(checkDeliveryFile({ name: "x.zip", size: MAX_DELIVERY_FILE_BYTES + 1 }).ok).toBe(false);
  expect(checkDeliveryFile({ name: "empty.txt", size: 0 })).toEqual({ ok: false, error: "empty.txt is empty." });
});

test("checkDeliveryFile: the list can hold up to 20 GB, counting what's there", () => {
  expect(checkDeliveryFile({ name: "a.zip", size: 2 * GB }, 18 * GB)).toEqual({ ok: true });
  const over = checkDeliveryFile({ name: "a.zip", size: 1 }, 20 * GB);
  expect(over.ok).toBe(false);
  expect(!over.ok && over.error).toBe("a.zip is 1 KB, and only 0 KB of the project's 20 GB for extra files is left.");
  expect(checkDeliveryFile({ name: "b.zip", size: 1.5 * GB }, 19 * GB)).toEqual({ ok: false, error: "b.zip is 1.5 GB, and only 1.0 GB of the project's 20 GB for extra files is left." });
});

test("checkDeliveryFile: untrusted input and names a download can't carry are refused", () => {
  expect(checkDeliveryFile({ name: 5, size: 1 })).toEqual({ ok: false, error: "Invalid file." });
  expect(checkDeliveryFile({ name: "a", size: "1" })).toEqual({ ok: false, error: "Invalid file." });
  expect(checkDeliveryFile({ name: "a", size: 1.5 })).toEqual({ ok: false, error: "Invalid file." });
  for (const name of ["", "a/b.zip", "a\\b.zip", "a\nb", "a\u0000", "a\u007f", "x".repeat(256)]) {
    expect(checkDeliveryFile({ name, size: 1 }).ok, JSON.stringify(name)).toBe(false);
  }
  expect(checkDeliveryFile({ name: "x".repeat(255), size: 1 }).ok).toBe(true);
  expect(checkDeliveryFile({ name: "Mästering notes (final) ✓.pdf", size: 1 }).ok).toBe(true);
});

test("deliveryFilePrefix and isDeliveryFileKey: only this project's files folder, then a uuid", () => {
  const prefix = deliveryFilePrefix(project);
  expect(prefix).toBe(`${project.workspace_id}/${project.id}/files/`);
  expect(isDeliveryFileKey(`${prefix}33333333-3333-4333-8333-333333333333`, project)).toBe(true);
  expect(isDeliveryFileKey(`${prefix}33333333-3333-4333-8333-333333333333/x`, project)).toBe(false);
  expect(isDeliveryFileKey(`${prefix}../x`, project)).toBe(false);
  expect(isDeliveryFileKey(`${prefix}`, project)).toBe(false);
  expect(isDeliveryFileKey(`${project.workspace_id}/other/files/33333333-3333-4333-8333-333333333333`, project)).toBe(false);
  expect(isDeliveryFileKey(42, project)).toBe(false);
});

test("replacedBytes: a file of the same name stops counting (replaced, not versioned)", () => {
  const files = [
    { name: "a.zip", size: 10 },
    { name: "b.zip", size: 20 },
  ];
  expect(replacedBytes(files, "a.zip")).toBe(10);
  expect(replacedBytes(files, "c.zip")).toBe(0);
});

test("timeLeft: said after 5 s, from the average rate, rounded up", () => {
  expect(timeLeft(10, 100, 4_999)).toBeNull();
  expect(timeLeft(0, 100, 10_000)).toBeNull();
  expect(timeLeft(100, 100, 10_000)).toBeNull();
  expect(timeLeft(50, 100, 10_000)).toBe("About 10 s left.");
  expect(timeLeft(25, 100, 10_000)).toBe("About 30 s left.");
  expect(timeLeft(10, 100, 10_000)).toBe("About 2 min left.");
  expect(timeLeft(64, 100, 360_000)).toBe("About 4 min left.");
});

test("capLine: the list against 20 GB, and what is still to send", () => {
  expect(capLine(0, 0)).toBe("0 GB of 20 GB");
  expect(capLine(2.4 * GB, 0)).toBe("2.4 GB of 20 GB");
  expect(capLine(2.4 * GB, 1.1 * GB)).toBe("2.4 GB of 20 GB, 1.1 GB still uploading");
});

test("extraFileRows: the order the files were added, while they go up and after (#584)", () => {
  type U = { id: string; name: string; busy: boolean };
  type F = { id: string; name: string };
  const up = (name: string, busy = true): U => ({ id: `u-${name}`, name, busy });
  const f = (name: string): F => ({ id: `f-${name}`, name });
  const going = (u: U) => u.busy;
  const ids = (rows: ReturnType<typeof extraFileRows<U, F>>) => rows.map((r) => `${r.kind}:${r.kind === "listed" ? r.file.name : r.upload.name}`);
  const added = [{ name: "artwork.png", last: up("artwork.png") }, { name: "credits.pdf", last: up("credits.pdf") }];

  // Nothing added this visit: the stored order.
  expect(ids(extraFileRows([f("b"), f("a")], [], [], going))).toEqual(["listed:b", "listed:a"]);
  // Both going up, after an older stored file.
  expect(ids(extraFileRows([f("old.txt")], [up("artwork.png"), up("credits.pdf")], added, going))).toEqual([
    "listed:old.txt",
    "upload:artwork.png",
    "upload:credits.pdf",
  ]);
  // credits finished first: it's stored, and stays second, under artwork still going up.
  expect(ids(extraFileRows([f("old.txt"), f("credits.pdf")], [up("artwork.png")], added, going))).toEqual([
    "listed:old.txt",
    "upload:artwork.png",
    "listed:credits.pdf",
  ]);
  // Both done: stored in the order they finished, shown in the order added.
  expect(ids(extraFileRows([f("credits.pdf"), f("artwork.png")], [], added, going))).toEqual(["listed:artwork.png", "listed:credits.pdf"]);
  // artwork's upload ended but the page hasn't its row yet: "Finishing…" in its place, never a gap.
  expect(ids(extraFileRows([f("credits.pdf")], [], added, going, new Set(["artwork.png"])))).toEqual([
    "finishing:artwork.png",
    "listed:credits.pdf",
  ]);
  // Cancelled or dismissed (not finishing): gone.
  expect(ids(extraFileRows([f("credits.pdf")], [], added, going))).toEqual(["listed:credits.pdf"]);
  // A failed re-upload of a stored name shows the failure and the stored file; a going one replaces the stored row.
  expect(ids(extraFileRows([f("artwork.png")], [up("artwork.png", false)], added.slice(0, 1), going))).toEqual([
    "upload:artwork.png",
    "listed:artwork.png",
  ]);
  expect(ids(extraFileRows([f("artwork.png")], [up("artwork.png")], added.slice(0, 1), going))).toEqual(["upload:artwork.png"]);
  // An upload the list wasn't told of still shows, at the end.
  expect(ids(extraFileRows([], [up("x.wav")], [], going))).toEqual(["upload:x.wav"]);
});

test.describe("waitingFilesLine (#576): extra files the active delivery doesn't carry", () => {
  const MB = 1024 * 1024;
  test("nothing in the list, or everything already released: no line", () => {
    expect(waitingFilesLine([], false)).toBeNull();
    expect(waitingFilesLine([], true)).toBeNull();
    expect(waitingFilesLine([{ size: MB, released: true }], true)).toBeNull();
  });
  test("before any release the whole list is ready for release, summed", () => {
    expect(waitingFilesLine([{ size: 2 * GB, released: false }, { size: 400 * MB, released: false }], false)).toBe(
      "2 extra files ready for release · 2.4 GB",
    );
    expect(waitingFilesLine([{ size: 176 * 1024, released: false }], false)).toBe("1 extra file ready for release · 176 KB");
  });
  test("with a delivery out, only the files added since count, and wait for the next release", () => {
    const files = [
      { size: 640 * MB, released: true },
      { size: Math.round(1.8 * GB), released: false },
    ];
    expect(waitingFilesLine(files, true)).toBe("1 extra file waits for the next release · 1.8 GB");
    expect(waitingFilesLine([...files, { size: 4 * MB, released: false }], true)).toBe("2 extra files wait for the next release · 1.8 GB");
  });
});
