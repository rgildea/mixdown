// The lines a branch adds, for the rules that judge only those (`personalEmails`, `gitleaksAllow` in `repo-rules.mts`).
// `check-pr.mts` reads a pull request's commits with it, `check-emails.mts` the branch you are working on (#875).
import { execFileSync } from "node:child_process";

export type AddedLine = { line: number; text: string };
/** Lines added to one file. `where` is the path, plus the commit when only that commit still has the lines. */
export type Added = { path: string; where: string; lines: AddedLine[] };

export function git(args: string[], env: NodeJS.ProcessEnv = process.env): string {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, env });
}

/** The diff format `addedLines` reads, whatever diff tool or path prefixes the reader's own git config sets. */
export const DIFF_FORMAT = [
  "--no-renames",
  "--unified=0",
  "--no-color",
  "--no-ext-diff",
  "--no-textconv",
  "--src-prefix=a/",
  "--dst-prefix=b/",
];

/** The lines a diff adds, by file (new-side line numbers). */
export function addedLines(diff: string): Map<string, AddedLine[]> {
  // A `+++ ` line is a file header only right after its `--- ` line: an added line whose text starts with `++ ` looks
  // the same.
  let file = "";
  let line = 0;
  let prev = "";
  const added = new Map<string, AddedLine[]>();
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

/** The branch's own commits since `mergeBase`. Merges of main are left out: their lines are main's. */
export function ownCommits(mergeBase: string, head: string): string[] {
  return git(["rev-list", "--no-merges", `${mergeBase}..${head}`]).split("\n").filter(Boolean);
}

/** The lines of `diff` that `net` doesn't have, labelled `path (label)`. */
export function notInNet(net: Map<string, AddedLine[]>, label: string, diff: string): Added[] {
  return [...addedLines(diff)].map(([path, lines]) => {
    const kept = new Set((net.get(path) ?? []).map((l) => l.text));
    return { path, where: `${path} (${label})`, lines: lines.filter((l) => !kept.has(l.text)) };
  });
}

/**
 * The lines a branch adds overall (`netDiff`, a merge's conflict resolution included), then the lines each of its own
 * commits adds that the net diff no longer has: they stay in the public history.
 */
export function branchAdditions(netDiff: string, commits: string[]): Added[] {
  const net = addedLines(netDiff);
  return [
    ...[...net].map(([path, lines]) => ({ path, where: path, lines })),
    ...commits.flatMap((sha) =>
      notInNet(net, `commit ${sha.slice(0, 7)}`, git(["show", "--format=", ...DIFF_FORMAT, sha])),
    ),
  ];
}
