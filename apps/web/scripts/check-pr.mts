// Runs the pull request rules of `repo-rules.mts` (#708) in CI's Rules job: closing keywords in the PR's title, body
// and commit messages, and emojis in its title and commit messages; a Changelog row for every changed ADR; and no
// personal emails or inline gitleaks allow markers in the lines any of the PR's commits adds (a line added in one commit
// and removed in a later one stays in the public history, and gitleaks scans each commit). Reads the PR from the
// environment the workflow sets:
//   PR_TITLE, PR_BODY, PR_BRANCH, BASE_SHA, HEAD_SHA.
// Run from inside a checkout that has both commits; CI runs main's copy of this script, so a PR can't change the rules
// that judge it (rules.yml). Exits 1 with one line per problem.
import { branchAdditions, DIFF_FORMAT, git, ownCommits } from "./added-lines.mts";
import { adrChangelog, branchIssue, closingKeywords, emojiLines, gitleaksAllow, personalEmails } from "./repo-rules.mts";

function env(name: string): string {
  const v = process.env[name];
  if (v === undefined) throw new Error(`${name} is not set`);
  return v;
}

const base = env("BASE_SHA");
const head = env("HEAD_SHA");
const own = branchIssue(env("PR_BRANCH"));
const mergeBase = git(["merge-base", base, head]).trim();

const problems: string[] = [];
const commits = ownCommits(mergeBase, head);
const texts: [string, string][] = [
  ["PR title", env("PR_TITLE")],
  ["PR body", env("PR_BODY")],
];
for (const sha of commits)
  texts.push([`commit ${sha.slice(0, 7)}`, git(["log", "-1", "--format=%B", sha])]);
for (const [where, text] of texts) {
  problems.push(...closingKeywords(where, text, own));
  // The PR body is exempt: the tool that opens a PR adds its own attribution line, emoji included.
  if (where !== "PR body")
    problems.push(...emojiLines(where, text).map((at) => `${at.replace(/:(\d+)$/, " line $1")}: emoji`));
  problems.push(...personalEmails(where, text.split("\n").map((t, i) => ({ line: i + 1, text: t }))));
}

const changedFiles = new Set<string>();
for (const { path, where, lines } of branchAdditions(git(["diff", ...DIFF_FORMAT, mergeBase, head]), commits)) {
  changedFiles.add(path);
  problems.push(...personalEmails(where, lines), ...gitleaksAllow(where, lines));
}

for (const row of git(["diff", "--no-renames", "--name-status", mergeBase, head]).split("\n")) {
  const [status, path] = row.split("\t");
  if (status !== "M" || !/^docs\/adr\/\d{4}-.+\.md$/.test(path)) continue;
  problems.push(...adrChangelog(path, git(["show", `${mergeBase}:${path}`]), git(["show", `${head}:${path}`])));
}

for (const p of problems) console.error(p);
if (problems.length > 0) {
  console.error(`\n${problems.length} PR rule problem(s). The rules: apps/web/scripts/repo-rules.mts`);
  process.exit(1);
}
console.log(`PR rules: ${texts.length} texts and ${changedFiles.size} changed files checked, no problems.`);
