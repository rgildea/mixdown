// The E2E tests a pull request adds or changes, for CI to repeat (#914): a flaky test is caught before it merges.
// Prints `key=value` lines for a step's GITHUB_OUTPUT. It runs before `npm ci`, so it reads the spec files as text.
//
// Usage: node apps/web/scripts/list-changed-tests.mts <base commit>, compared with HEAD.
import { DIFF_FORMAT, git } from "./added-lines.mts";
import { repeatsFor, testSpans, touches } from "./changed-tests.mts";

process.chdir(git(["rev-parse", "--show-toplevel"]).trim());
// Renames are followed, so moving a file repeats only the tests that changed in it.
const diff = git(["diff", ...DIFF_FORMAT, "--find-renames", process.argv[2], "HEAD", "--", "apps/web/e2e"]);
const tests = diff.split(/^(?=diff --git )/m).flatMap((fileDiff) => {
  // A deleted file has no `+++ b/` line, nor has one that was only renamed.
  const file = /^\+\+\+ b\/apps\/web\/(.+\.spec\.ts)$/m.exec(fileDiff)?.[1];
  if (!file) return [];
  return testSpans(git(["show", `HEAD:apps/web/${file}`]))
    .filter((span) => touches(fileDiff, span))
    .map((span) => `${file}:${span.start}`);
});
const isSerial = (test: string) => test.includes(".serial.spec.ts:");
console.log(`tests=${tests.filter((t) => !isSerial(t)).join(" ")}`);
console.log(`serial=${tests.filter(isSerial).join(" ")}`);
console.log(`count=${tests.length}`);
console.log(`repeats=${tests.length ? repeatsFor(tests.length) : 0}`);
