import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { leftToOtherPart, splitSpecs } from "../e2e/parts";

const dir = path.resolve(__dirname, "../e2e");

test("every spec file runs in exactly one part", () => {
  const all = fs.readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".spec.ts")).map((name) => `**/${name}`);
  const left = [...leftToOtherPart(dir, "1"), ...leftToOtherPart(dir, "2")];
  expect(left.sort()).toEqual(all.sort());
});

test("serial files go to part 2, the rest to the part with fewer tests so far", () => {
  const parts = splitSpecs([
    { name: "small.spec.ts", tests: 2 },
    { name: "a.serial.spec.ts", tests: 9 },
    { name: "big.spec.ts", tests: 10 },
    { name: "mid.phone.spec.ts", tests: 7 },
  ]);
  expect(parts).toEqual({ 1: ["big.spec.ts"], 2: ["a.serial.spec.ts", "mid.phone.spec.ts", "small.spec.ts"] });
});

test("without E2E_PART everything runs, and a wrong value is refused", () => {
  expect(leftToOtherPart(dir, undefined)).toEqual([]);
  expect(() => leftToOtherPart(dir, "3")).toThrow("E2E_PART");
  expect(() => leftToOtherPart(dir, "")).toThrow("E2E_PART");
});
