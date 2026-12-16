// The guard `playwright.config.ts` runs before an E2E run outside CI (#719): the whole suite takes minutes, and an agent
// running it in its own container can't answer anyone meanwhile (AGENTS.md). CI runs it on every ready PR.

/** Options that take a value (`--project chromium`), so the word after them isn't a file filter. */
const TAKES_VALUE = new Set([
  "--add-reporter", "--browser", "-c", "--config", "-G", "--grep-invert", "--global-timeout", "-j", "--workers",
  "--last-failed-file", "--max-failures", "--output", "--project", "--repeat-each", "--reporter", "--retries",
  "--run-agents", "--shard", "--test-list-invert", "--timeout", "--tsconfig", "--ui-host", "--ui-port",
  "--update-source-method",
]);
/** Options that pick some tests rather than all. */
const NARROWS = /^(-g|--grep|--last-failed|--only-changed|--list|--test-list)(=|$)/;

/**
 * Is `argv` (Node's `process.argv`) a `playwright test` run of every test? A file or folder filter, `--grep`,
 * `--last-failed`, `--only-changed`, `--test-list` or `--list` makes it a part; `--project` alone doesn't.
 */
export function runsWholeSuite(argv: string[]): boolean {
  const at = argv.indexOf("test");
  if (at < 0) return false;
  const args = argv.slice(at + 1);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (NARROWS.test(arg)) return false;
    if (TAKES_VALUE.has(arg)) {
      // `--project a b` lists several projects: skip every word up to the next option.
      if (arg === "--project") while (i + 1 < args.length && !args[i + 1].startsWith("-")) i++;
      else i++;
      continue;
    }
    // `-u` takes an optional mode; a word after it that isn't one is a file filter.
    if (/^(-u|--update-snapshots)$/.test(arg) && /^(all|changed|missing|none)$/.test(args[i + 1] ?? "")) {
      i++;
      continue;
    }
    if (!arg.startsWith("-")) return false;
  }
  return true;
}
