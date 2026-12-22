// Refuses a personal email address in any line this branch adds, before it is committed (#875). Part of `npm run check`;
// CI's Rules job applies the same rule to the pull request (`check-pr.mts`). It compares with `origin/main`, so an
// address already on main passes, and reads the working tree (new files included), what is staged, and each of the
// branch's commits: a later commit that removes an address leaves it in the public history. Exits 1 with one line per
// problem.
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { addedLines, branchAdditions, DIFF_FORMAT, git, notInNet, ownCommits } from "./added-lines.mts";
import { personalEmails } from "./repo-rules.mts";

process.chdir(git(["rev-parse", "--show-toplevel"]).trim());

function findMergeBase(): string | null {
  try {
    return git(["merge-base", "origin/main", "HEAD"]).trim();
  } catch {
    return null;
  }
}

/** The working tree against `mergeBase`. New files are marked in a copy of the index, so yours stays as it is. */
function workingTreeDiff(mergeBase: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), "check-emails-"));
  try {
    const index = path.join(dir, "index");
    copyFileSync(git(["rev-parse", "--git-path", "index"]).trim(), index);
    const env = { ...process.env, GIT_INDEX_FILE: index };
    git(["add", "--intent-to-add", "."], env);
    return git(["diff", ...DIFF_FORMAT, mergeBase], env);
  } finally {
    rmSync(dir, { recursive: true });
  }
}

const mergeBase = findMergeBase();
if (mergeBase === null) {
  // CI checks a pull request out without main (`fetch-depth: 2`); the Rules job checks its emails there.
  const skip = Boolean(process.env.CI);
  console.error(
    `Emails: not checked, can't find where this branch left origin/main. ${skip ? "The Rules job checks the pull request." : "Run `git fetch origin main` (with `--unshallow` in a shallow clone), then try again."}`,
  );
  process.exit(skip ? 0 : 1);
}

const netDiff = workingTreeDiff(mergeBase);
const added = [
  ...branchAdditions(netDiff, ownCommits(mergeBase, "HEAD")),
  ...notInNet(addedLines(netDiff), "staged", git(["diff", "--cached", ...DIFF_FORMAT, "HEAD"])),
];
const problems = added.flatMap(({ where, lines }) => personalEmails(where, lines));
for (const p of problems) console.error(p);
if (problems.length > 0) {
  console.error(
    `\n${problems.length} email address(es) in lines this branch adds. Use a made-up address at @example.test. One that is already in a commit has to be taken out of that commit (amend or rebase): the Rules job reads every commit.`,
  );
  process.exit(1);
}
console.log("Emails: no personal address in the lines this branch adds.");
