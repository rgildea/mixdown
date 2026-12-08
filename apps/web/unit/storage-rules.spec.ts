// A storage cap per workspace (#573, ADR 0027): the refusal's words and the early check.
import { expect, test } from "@playwright/test";
import { earlyRefusal, formatLimit, parseStorageFull, storageRefusal, storageUsage } from "../src/lib/storage-rules";

const KB = 1024;
const MB = 1024 ** 2;
const GB = 1024 ** 3;

test("the limit reads as whole GB, or with one decimal", () => {
  expect(formatLimit(20 * GB)).toBe("20 GB");
  expect(formatLimit(1.5 * GB)).toBe("1.5 GB");
  expect(formatLimit(500 * MB)).toBe("500 MB");
});

test("ADR 0027's example: the room left in the file's unit", () => {
  expect(storageRefusal(480 * MB, 210 * MB, 20 * GB)).toBe(
    "Not enough room: this file is 480 MB and your studio has 210 MB left of its 20 GB. Delete older versions or extra files to make room.",
  );
});

test("the file rounds up and the room down, so a near miss never reads as fitting", () => {
  expect(storageRefusal(480 * MB + 1, 480 * MB - 1, 20 * GB)).toContain("this file is 481 MB and your studio has 479 MB left");
  expect(storageRefusal(1.2 * GB, 1.19 * GB, 20 * GB)).toContain("this file is 1.2 GB and your studio has 1.1 GB left");
  expect(storageRefusal(2 * GB, 1.5 * GB, 20 * GB)).toContain("this file is 2 GB and your studio has 1.5 GB left");
});

test("small files and less than a unit left", () => {
  expect(storageRefusal(300 * KB, 10 * KB, 20 * GB)).toContain("this file is 300 KB and your studio has 10 KB left");
  expect(storageRefusal(5 * MB, 512 * KB, 20 * GB)).toContain("your studio has 0 MB left");
});

test("a studio over its limit (by previews) has 0 left", () => {
  expect(storageRefusal(5 * MB, -3 * MB, 20 * GB)).toContain("your studio has 0 MB left of its 20 GB");
});

test("the early check: null when the file fits exactly, the refusal past it", () => {
  expect(earlyRefusal(10 * MB, { used: 20 * GB - 10 * MB, limit: 20 * GB })).toBeNull();
  expect(earlyRefusal(10 * MB + 1, { used: 20 * GB - 10 * MB, limit: 20 * GB })).toContain("Not enough room");
  expect(earlyRefusal(1, { used: 21 * GB, limit: 20 * GB })).toContain("0 KB left");
});

test("MX507's detail and hint are read as numbers, else null", () => {
  expect(parseStorageFull({ details: "123", hint: "456" })).toEqual({ left: 123, limit: 456 });
  expect(parseStorageFull({ details: "", hint: "456" })).toBeNull();
  expect(parseStorageFull({ details: "x", hint: "456" })).toBeNull();
  expect(parseStorageFull({ details: null, hint: null })).toBeNull();
});

const G = 1024 ** 3;
const M = 1024 ** 2;

test("usage: used rounds up, left down, in GB with one decimal", () => {
  const u = storageUsage({ used: 12.34 * G, limit: 20 * G, pendingDelete: 0, held: 0 });
  expect([u.used, u.left, u.limit, u.state, u.freeing]).toEqual(["12.4 GB", "7.6 GB", "20 GB", "ok", null]);
  expect(u.percent).toBeCloseTo(61.7, 1);
});

test("usage: an empty studio, and small amounts in their own unit", () => {
  expect(storageUsage({ used: 0, limit: 20 * G, pendingDelete: 0, held: 0 })).toMatchObject({ used: "0 KB", left: "20 GB", percent: 0, state: "ok" });
  expect(storageUsage({ used: 300 * M, limit: 20 * G, pendingDelete: 0, held: 0 }).used).toBe("300 MB");
});

test("usage: near from exactly 90%, full once less than 1% is left", () => {
  expect(storageUsage({ used: 0.9 * G * 20 - 1, limit: 20 * G, pendingDelete: 0, held: 0 }).state).toBe("ok");
  expect(storageUsage({ used: 0.9 * G * 20, limit: 20 * G, pendingDelete: 0, held: 0 }).state).toBe("near");
  expect(storageUsage({ used: 20 * G - 0.21 * G, limit: 20 * G, pendingDelete: 0, held: 0 }).state).toBe("near");
  expect(storageUsage({ used: 20 * G - 100 * M, limit: 20 * G, pendingDelete: 0, held: 0 })).toMatchObject({ state: "full", left: "100 MB" });
});

test("usage: over the limit (by previews) is full, 0 left, the meter capped at 100", () => {
  expect(storageUsage({ used: 20.5 * G, limit: 20 * G, pendingDelete: 0, held: 0 })).toMatchObject({ state: "full", left: "0 KB", percent: 100 });
});

test("usage: deletes still being cleared are named, rounded up so a tiny one isn't 0", () => {
  expect(storageUsage({ used: 19 * G, limit: 20 * G, pendingDelete: 1.2 * G, held: 0 }).freeing).toBe("1.2 GB");
  expect(storageUsage({ used: G, limit: 20 * G, pendingDelete: 10, held: 0 }).freeing).toBe("1 KB");
});

test("usage: what unfinished uploads hold is named apart from deletes", () => {
  expect(storageUsage({ used: 5 * G, limit: 20 * G, pendingDelete: 0, held: 1.5 * G })).toMatchObject({ freeing: null, held: "1.5 GB" });
  expect(storageUsage({ used: 5 * G, limit: 20 * G, pendingDelete: 0, held: 0 }).held).toBeNull();
});
