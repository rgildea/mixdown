// Which tests of a spec file a diff adds or changes, for `list-changed-tests.mts` (#914).
//
// A test counts as changed when the diff adds, edits or removes a line inside its `test(...)` call. Code outside one (a
// shared helper, a `beforeEach`) counts for no test: a helper can touch every test, and the usual E2E run covers those.

/** The first and last line of a `test(...)` call, counted from 1. Playwright knows a test by its first line. */
export type TestSpan = { start: number; end: number };

const MOST_REPEATS = 10;
/** Past this many runs in all, each test is repeated fewer times, so a PR that edits many tests can't take an hour. */
const MOST_RUNS = 200;

export function repeatsFor(tests: number): number {
  return Math.max(1, Math.min(MOST_REPEATS, Math.floor(MOST_RUNS / tests)));
}

/**
 * Every `test(...)` in a spec file. A call ends at the next `});` or `);` line indented like its first. (A wrapped
 * signature's `}) => {` is indented the same, but doesn't end the call.)
 */
export function testSpans(source: string): TestSpan[] {
  const lines = source.split("\n");
  return lines.flatMap((line, i) => {
    const indent = /^(\s*)test\(/.exec(line)?.[1];
    if (indent === undefined) return [];
    if (line.endsWith(");")) return [{ start: i + 1, end: i + 1 }];
    const length = lines.slice(i + 1).findIndex((l) => /^[})].*\);$/.test(l.slice(indent.length)) && l.startsWith(indent));
    if (length < 0) throw new Error(`No end found for the test on line ${i + 1}: ${line}`);
    return [{ start: i + 1, end: i + 2 + length }];
  });
}

/** Does a `--unified=0` diff of one file change a line inside `span`? */
export function touches(diff: string, span: TestSpan): boolean {
  return [...diff.matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)].some(([, at, count]) => {
    const first = Number(at);
    // Lines only removed: they were between line `first` and the next one.
    if (count === "0") return span.start <= first && first < span.end;
    return first <= span.end && first + Number(count ?? 1) - 1 >= span.start;
  });
}
