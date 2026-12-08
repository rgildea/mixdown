// A storage cap per workspace (#573, ADR 0027): the refusal's words and the early check.
import { expect, test } from "@playwright/test";
import { earlyRefusal, formatLimit, parseStorageFull, storageRefusal } from "../src/lib/storage-rules";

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
