// The guard `playwright.config.ts` runs before an E2E run outside CI (#719): the whole suite takes minutes, and an agent
// running it in its own container can't answer anyone meanwhile (AGENTS.md). CI runs it on every ready PR.

/** Options that take a value (`--project chromium`), so the word after them isn't a file filter (Playwright 1.63). */
const TAKES_VALUE = new Set([
  "--add-reporter", "--browser", "-c", "--config", "-G", "--grep-invert", "--global-timeout", "-j", "--workers",
  "--last-failed-file", "--max-failures", "--output", "--project", "--repeat-each", "--reporter", "--retries",
  "--run-agents", "--shard", "--test-list-invert", "--timeout", "--trace", "--tsconfig", "--ui-host", "--ui-port",
  "--update-source-method",
]);
/** Options whose value is optional, with the values they take: any other word after them is a file filter. */
const OPTIONAL_VALUE: Record<string, RegExp> = {
  "-u": /^(all|changed|missing|none)$/,
  "--update-snapshots": /^(all|changed|missing|none)$/,
  "--debug": /^(inspector|cli)$/,
};
/** Options that take no value. */
const FLAGS = new Set([
  "--fail-on-flaky-tests", "--forbid-only", "--fully-parallel", "--headed", "--ignore-snapshots", "--no-deps",
  "--pass-with-no-tests", "--quiet", "--ui", "-x", "--",
]);
/** Options that pick some tests rather than all. */
const NARROWS = /^(-g|--grep|--last-failed|--only-changed|--list|--test-list)(=|$)/;

/**
 * Is `argv` (Node's `process.argv`) a `playwright test` run of every test? A file or folder filter, `--grep`,
 * `--last-failed`, `--only-changed`, `--test-list` or `--list` makes it a part; `--project` alone doesn't. An option
 * this file doesn't know is taken to swallow the word after it, so a new option can only make the guard refuse.
 */
export function runsWholeSuite(argv: string[]): boolean {
  const at = argv.indexOf("test");
  if (at < 0) return false;
  const args = argv.slice(at + 1);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const next = args[i + 1] ?? "";
    if (NARROWS.test(arg)) return false;
    if (!arg.startsWith("-")) return false;
    if (arg.includes("=") || FLAGS.has(arg)) continue;
    if (arg in OPTIONAL_VALUE) {
      if (OPTIONAL_VALUE[arg].test(next)) i++;
      continue;
    }
    // `--project a b` lists several projects: skip every word up to the next option.
    if (arg === "--project") while (i + 1 < args.length && !args[i + 1].startsWith("-")) i++;
    else if (TAKES_VALUE.has(arg) || !next.startsWith("-")) i++;
  }
  return true;
}
