// Runs the pull request rules of `repo-rules.mts` (#708) in CI's Rules job: closing keywords in the PR's title, body
// and commit messages, and emojis in its title and commit messages; a Changelog row for every changed ADR; and no
// personal emails or inline gitleaks allow markers in the lines any of the PR's commits adds (a line added in one commit
// and removed in a later one stays in the public history, and gitleaks scans each commit). Reads the PR from the
// environment the workflow sets:
//   PR_TITLE, PR_BODY, PR_BRANCH, BASE_SHA, HEAD_SHA.
// Run from inside a checkout that has both commits; CI runs main's copy of this script, so a PR can't change the rules
// that judge it (rules.yml). Exits 1 with one line per problem.
import { execFileSync } from "node:child_process";
import { adrChangelog, branchIssue, closingKeywords, emojiLines, gitleaksAllow, personalEmails } from "./repo-rules.mts";

function env(name: string): string {
  const v = process.env[name];
  if (v === undefined) throw new Error(`${name} is not set`);
  return v;
}
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });

const base = env("BASE_SHA");
const head = env("HEAD_SHA");
const own = branchIssue(env("PR_BRANCH"));
const mergeBase = git("merge-base", base, head).trim();

const problems: string[] = [];
const commits = git("rev-list", "--no-merges", `${mergeBase}..${head}`).split("\n").filter(Boolean);
const texts: [string, string][] = [
  ["PR title", env("PR_TITLE")],
  ["PR body", env("PR_BODY")],
];
for (const sha of commits)
  texts.push([`commit ${sha.slice(0, 7)}`, git("log", "-1", "--format=%B", sha)]);
for (const [where, text] of texts) {
  problems.push(...closingKeywords(where, text, own));
  // The PR body is exempt: the tool that opens a PR adds its own attribution line, emoji included.
  if (where !== "PR body")
    problems.push(...emojiLines(where, text).map((at) => `${at.replace(/:(\d+)$/, " line $1")}: emoji`));
  problems.push(...personalEmails(where, text.split("\n").map((t, i) => ({ line: i + 1, text: t }))));
}

/** The lines a diff adds, by file (new-side line numbers). */
function addedLines(diff: string): Map<string, { line: number; text: string }[]> {
  // A `+++ ` line is a file header only right after its `--- ` line: an added line whose text starts with `++ ` looks
  // the same.
  let file = "";
  let line = 0;
  let prev = "";
  const added = new Map<string, { line: number; text: string }[]>();
  for (const l of diff.split("\n")) {
    const header = l.startsWith("+++ ") && prev.startsWith("--- ");
    prev = l;
    if (header) file = l === "+++ /dev/null" ? "" : l.slice(6);
    else if (l.startsWith("@@")) line = Number(/\+(\d+)/.exec(l)?.[1]);
    else if (file && l.startsWith("+")) {
      const list = added.get(file) ?? [];
      list.push({ line, text: l.slice(1) });
      added.set(file, list);
      line++;
    }
  }
  return added;
}

// The lines the PR adds overall (a merge's conflict resolution included), then the lines each of its own commits adds
// that the net diff no longer has (merges of main left out: their lines are main's).
const net = addedLines(git("diff", "--no-renames", "--unified=0", "--no-color", mergeBase, head));
for (const [path, lines] of net) problems.push(...personalEmails(path, lines), ...gitleaksAllow(path, lines));
const changedFiles = new Set(net.keys());
for (const sha of commits) {
  for (const [path, lines] of addedLines(git("show", "--format=", "--no-renames", "--unified=0", "--no-color", sha))) {
    changedFiles.add(path);
    const kept = new Set((net.get(path) ?? []).map((l) => l.text));
    const gone = lines.filter((l) => !kept.has(l.text));
    const where = `${path} (commit ${sha.slice(0, 7)})`;
    problems.push(...personalEmails(where, gone), ...gitleaksAllow(where, gone));
  }
}

for (const row of git("diff", "--no-renames", "--name-status", mergeBase, head).split("\n")) {
  const [status, path] = row.split("\t");
  if (status !== "M" || !/^docs\/adr\/\d{4}-.+\.md$/.test(path)) continue;
  problems.push(...adrChangelog(path, git("show", `${mergeBase}:${path}`), git("show", `${head}:${path}`)));
}

for (const p of problems) console.error(p);
if (problems.length > 0) {
  console.error(`\n${problems.length} PR rule problem(s). The rules: apps/web/scripts/repo-rules.mts`);
  process.exit(1);
}
console.log(`PR rules: ${texts.length} texts and ${changedFiles.size} changed files checked, no problems.`);
