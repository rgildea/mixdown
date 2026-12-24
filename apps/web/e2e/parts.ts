import fs from "node:fs";
import path from "node:path";

// CI runs E2E as two jobs side by side (`E2E_PART=1` and `E2E_PART=2`, #766), each with its own stack. Playwright's own
// `--shard` doesn't fit: it runs a project's dependencies in full in every shard, so the one with `serial` would run all
// of `chromium` too.

export type SpecFile = { name: string; tests: number };

/**
 * Which spec files each part runs. The serial files all go to part 2, whose job has no checks or pgTAP to run first.
 * The rest are dealt out largest first, each to the part with fewer tests so far, so new files spread on their own.
 */
export function splitSpecs(files: SpecFile[]): Record<1 | 2, string[]> {
  const isSerial = (f: SpecFile) => f.name.endsWith(".serial.spec.ts");
  const parts = { 1: [] as string[], 2: files.filter(isSerial).map((f) => f.name) };
  const tests = { 1: 0, 2: 0 };
  const rest = files.filter((f) => !isSerial(f)).sort((a, b) => b.tests - a.tests || (a.name < b.name ? -1 : 1));
  for (const f of rest) {
    const part = tests[1] <= tests[2] ? 1 : 2;
    parts[part].push(f.name);
    tests[part] += f.tests;
  }
  return parts;
}

/** The spec files in `dir` that `part` leaves to the other job, as Playwright `testIgnore` globs. No part: none. */
export function leftToOtherPart(dir: string, part: string | undefined): string[] {
  if (part === undefined) return [];
  if (part !== "1" && part !== "2") throw new Error(`E2E_PART must be 1, 2 or webkit, not "${part}"`);
  const files = fs.readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".spec.ts")).map((name) => ({
    name,
    tests: fs.readFileSync(path.join(dir, name), "utf8").match(/^\s*test\(/gm)?.length ?? 0,
  }));
  return splitSpecs(files)[part === "1" ? 2 : 1].map((name) => `**/${name}`);
}
