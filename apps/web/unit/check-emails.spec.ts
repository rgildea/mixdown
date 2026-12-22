// `scripts/check-emails.mts` (#875), run in a throwaway git repo whose `origin/main` is a plain ref.
import { expect, test } from "@playwright/test";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const SCRIPT = path.join(__dirname, "../scripts/check-emails.mts");
// Built at run time: the rule reads this file's added lines too.
const personal = (name: string) => [name, "mail.co.uk"].join("@");

let repo: string;
const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false", ...args], {
    cwd: repo,
    encoding: "utf8",
  });
const write = (file: string, text: string) => writeFileSync(path.join(repo, file), text);
function commit(file: string, text: string) {
  write(file, text);
  git("add", file);
  git("commit", "-qm", file);
}
function check(ci = "", config: [string, string][] = []) {
  // `git config` as environment variables: they win over every config file.
  const gitConfig = config.flatMap(([key, value], i) => [
    [`GIT_CONFIG_KEY_${i}`, key],
    [`GIT_CONFIG_VALUE_${i}`, value],
  ]);
  const { status, stdout, stderr } = spawnSync(process.execPath, [SCRIPT], {
    cwd: repo,
    env: { ...process.env, CI: ci, GIT_CONFIG_COUNT: String(config.length), ...Object.fromEntries(gitConfig) },
    encoding: "utf8",
  });
  return { status, out: stdout + stderr };
}

test.beforeEach(() => {
  repo = mkdtempSync(path.join(tmpdir(), "check-emails-spec-"));
  git("init", "-q", "-b", "main");
  commit("old.md", `${personal("onmain")}\n`);
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("checkout", "-qb", "s1/1-story");
});
test.afterEach(() => rmSync(repo, { recursive: true }));

test("an address already on main passes, and so does a made-up one the branch adds", () => {
  write("old.md", `${personal("onmain")}\njane@example.test\n`);
  expect(check()).toMatchObject({ status: 0 });
});

test("an uncommitted address fails, in an edited file and in a new one, and git's index stays as it was", () => {
  write("old.md", `${personal("onmain")}\n${personal("edited")}\n`);
  write("new.md", `hi\n${personal("newfile")}\n`);
  const { status, out } = check();
  expect(status).toBe(1);
  expect(out).toContain(`old.md:2: email address ${personal("edited")}`);
  expect(out).toContain(`new.md:2: email address ${personal("newfile")}`);
  expect(out).toContain("@example.test");
  expect(out).not.toContain(personal("onmain"));
  expect(git("status", "--porcelain")).toBe(" M old.md\n?? new.md\n");
});

for (const [key, value] of [
  ["diff.noprefix", "true"],
  ["diff.external", "true"],
  ["diff.blank.textconv", "true"],
])
  test(`the reader's own git config doesn't change what is read: ${key}`, () => {
    write(".git/info/attributes", "*.md diff=blank\n");
    write("old.md", `${personal("onmain")}\n${personal("edited")}\n`);
    expect(check("", [[key, value]])).toMatchObject({ status: 1, out: expect.stringContaining("old.md:2: email address") });
  });

test("an address that is staged fails after the file on disk is fixed", () => {
  write("new.md", personal("staged"));
  git("add", "new.md");
  write("new.md", "fixed");
  expect(check()).toMatchObject({ status: 1, out: expect.stringContaining(`new.md (staged):1: email address`) });
});

test("an address in a commit fails even after a later commit removes it", () => {
  commit("a.md", personal("committed"));
  const sha = git("rev-parse", "--short=7", "HEAD").trim();
  commit("a.md", "fixed");
  expect(check()).toMatchObject({ status: 1, out: expect.stringContaining(`a.md (commit ${sha}):1: email address`) });
});

test("without origin/main it says so: a failure locally, a skip in CI", () => {
  git("update-ref", "-d", "refs/remotes/origin/main");
  expect(check()).toMatchObject({ status: 1, out: expect.stringContaining("git fetch origin main") });
  expect(check("true")).toMatchObject({ status: 0, out: expect.stringContaining("Emails: not checked") });
});
