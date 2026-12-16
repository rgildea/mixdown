// Runs the file rules of `repo-rules.mts` over every tracked file of the git checkout it is run from (#708). Part of
// `npm run check`, and CI's Rules job runs the base branch's copy of it on every PR, docs-only ones included. Exits 1
// with one line per problem.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  adrIndex,
  appVocabulary,
  databaseDocs,
  deniedDependencies,
  markdownLinks,
  noEmojis,
  noHardcodedDevUser,
  noServiceRole,
  pythonOnlyInDocs,
  typeScriptOnly,
  uiVoice,
  type RepoFile,
} from "./repo-rules.mts";

const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const paths = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean);
const TEXT = /\.(md|ts|tsx|mts|mjs|js|cjs|css|sql|ya?ml|json|toml|sh|txt)$|(^|\/)(AGENTS|CLAUDE)\.md$/;
// A path git lists but the working tree no longer has (deleted, not yet staged) is skipped.
const files: RepoFile[] = paths.filter((p) => TEXT.test(p)).flatMap((p) => {
  try {
    return [{ path: p, text: readFileSync(path.join(root, p), "utf8") }];
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
});

const problems = [
  ...noEmojis(files),
  ...noHardcodedDevUser(files),
  ...typeScriptOnly(paths),
  ...pythonOnlyInDocs(paths),
  ...appVocabulary(files),
  ...noServiceRole(files),
  ...uiVoice(files),
  ...deniedDependencies(files),
  ...adrIndex(files),
  ...databaseDocs(files),
  ...markdownLinks(files, new Set(paths)),
];
for (const p of problems) console.error(p);
if (problems.length > 0) {
  console.error(`\n${problems.length} repo rule problem(s). The rules: apps/web/scripts/repo-rules.mts`);
  process.exit(1);
}
console.log(`Repo rules: ${files.length} files checked, no problems.`);
