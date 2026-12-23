// `scripts/changed-tests.mts` and `list-changed-tests.mts` (#914): which E2E tests CI repeats. The last tests run it in a throwaway git repo.
import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import ts from "typescript";
import { repeatsFor, testSpans, type TestSpan } from "../scripts/changed-tests.mts";

const SCRIPT = path.join(__dirname, "../scripts/list-changed-tests.mts");
const E2E = path.join(__dirname, "../e2e");

test("each test runs ten times, and fewer when a PR changes many", () => {
  expect([1, 20, 21, 50, 200, 300].map(repeatsFor)).toEqual([10, 10, 9, 4, 1, 1]);
});

test("every test in the E2E folder has the span TypeScript's parser gives it", () => {
  for (const name of fs.readdirSync(E2E).filter((f) => f.endsWith(".spec.ts"))) {
    const source = fs.readFileSync(path.join(E2E, name), "utf8");
    const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest);
    const lineAt = (pos: number) => file.getLineAndCharacterOfPosition(pos).line + 1;
    const parsed: TestSpan[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "test")
        parsed.push({ start: lineAt(node.getStart(file)), end: lineAt(node.end) });
      ts.forEachChild(node, visit);
    };
    visit(file);
    expect(testSpans(source), name).toEqual(parsed);
  }
});

const SPEC = `import { test } from "@playwright/test";

const helper = () => 1;

test("one", async () => {
  await a();
  await b();
});

for (const n of [1, 2]) {
  test(\`loop \${n}\`, async () => {
    await c();
  });
}

test("short", async () => {});

test("wrapped", async ({
  page,
}) => {
  await f();
});
`;

let repo: string;
const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false", ...args], { cwd: repo });
function write(file: string, text: string) {
  const full = path.join(repo, "apps/web/e2e", file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text);
}
function changed() {
  git("add", "-A");
  git("commit", "-qm", "change");
  const out = execFileSync(process.execPath, [SCRIPT, "HEAD^1"], { cwd: repo, encoding: "utf8" });
  return Object.fromEntries(out.trim().split("\n").map((line) => line.split("=")));
}

test.beforeEach(() => {
  repo = fs.mkdtempSync(path.join(tmpdir(), "changed-tests-spec-"));
  git("init", "-q", "-b", "main");
  write("a.spec.ts", SPEC);
  git("add", "-A");
  git("commit", "-qm", "base");
});
test.afterEach(() => fs.rmSync(repo, { recursive: true }));

const none = { tests: "", serial: "", count: "0", repeats: "0" };

test("an edited line and a removed line count for the test they are in", () => {
  write("a.spec.ts", SPEC.replace("  await b();\n", "").replace("await c()", "await d()"));
  expect(changed()).toEqual({ tests: "e2e/a.spec.ts:5 e2e/a.spec.ts:10", serial: "", count: "2", repeats: "10" });
});

test("an edit counts in a test whose signature is wrapped", () => {
  write("a.spec.ts", SPEC.replace("await f()", "await g()"));
  expect(changed()).toMatchObject({ tests: "e2e/a.spec.ts:18", count: "1" });
});

test("a change outside every test, or in a shared helper file, repeats nothing", () => {
  write("a.spec.ts", SPEC.replace("=> 1", "=> 2"));
  write("share.ts", "export {};\n");
  expect(changed()).toEqual(none);
});

test("a removed test, a deleted file and a file only renamed repeat nothing", () => {
  write("a.spec.ts", SPEC.replace(/test\("one"[\s\S]*?\n}\);\n\n/, ""));
  expect(changed()).toEqual(none);
  git("mv", "apps/web/e2e/a.spec.ts", "apps/web/e2e/b.spec.ts");
  expect(changed()).toEqual(none);
  fs.rmSync(path.join(repo, "apps/web/e2e/b.spec.ts"));
  expect(changed()).toEqual(none);
});

test("a new test repeats, and serial files are listed apart", () => {
  write("a.spec.ts", `${SPEC}\ntest("new", async () => {\n  await e();\n});\n`);
  write("b.serial.spec.ts", 'test("s", async () => {\n});\n');
  expect(changed()).toEqual({ tests: "e2e/a.spec.ts:24", serial: "e2e/b.serial.spec.ts:1", count: "2", repeats: "10" });
});
