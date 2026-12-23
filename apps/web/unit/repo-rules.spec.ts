import { expect, test } from "@playwright/test";
import {
  adrChangelog,
  adrIndex,
  appVocabulary,
  branchIssue,
  closingKeywords,
  databaseDocs,
  DB_DOCS,
  DB_RULES_TEST,
  deniedDependencies,
  gitleaksAllow,
  markdownLinks,
  noEmojis,
  noHardcodedDevUser,
  noServiceRole,
  personalEmails,
  pythonOnlyInDocs,
  typeScriptOnly,
  uiVoice,
} from "../scripts/repo-rules.mts";

test("emojis are refused in code and docs, kept in unit test data, and text symbols pass", () => {
  expect(noEmojis([{ path: "apps/web/src/a.tsx", text: "ok\n<p>Saved 🎉</p>" }])).toEqual([
    "apps/web/src/a.tsx:2: emoji (no emojis in code, UI copy or docs)",
  ]);
  expect(noEmojis([{ path: "docs/x.md", text: "Warning \u26A0\uFE0F" }])).toHaveLength(1);
  expect(noEmojis([{ path: "notes/s16/708.md", text: "✅ done" }])).toHaveLength(1);
  expect(noEmojis([{ path: "apps/web/unit/x.spec.ts", text: '"🎧"' }])).toEqual([]);
  // Text-style symbols the UI uses as glyphs: check, cross, warning sign, star, ellipsis.
  expect(noEmojis([{ path: "apps/web/src/a.tsx", text: "✓ ✕ ⚠ ☆ ⋯ ▶" }])).toEqual([]);
});

test("a literal dev@ user fails in E2E code, not in users.ts", () => {
  expect(noHardcodedDevUser([{ path: "apps/web/e2e/a.spec.ts", text: 'await signIn(page, "dev@example.test")' }])).toHaveLength(1);
  expect(noHardcodedDevUser([{ path: "apps/web/e2e/a.spec.ts", text: '"dev2@example.test"' }])).toHaveLength(1);
  expect(noHardcodedDevUser([{ path: "apps/web/e2e/users.ts", text: "`dev-w${i}@example.test`" }])).toEqual([]);
  expect(noHardcodedDevUser([{ path: "apps/web/e2e/a.spec.ts", text: "dev-w0@example.test" }])).toEqual([]);
});

test("new JavaScript files fail; listed and vendored ones pass", () => {
  expect(typeScriptOnly(["apps/web/scripts/new.mjs", "scripts/x.js", "a/b.cjs"])).toHaveLength(3);
  expect(typeScriptOnly(["apps/web/eslint.config.mjs", "apps/web/public/vendor/libflac/x.js", "apps/web/scripts/x.mts"])).toEqual([]);
  expect(typeScriptOnly(["docs/specs/999-new/scripts/mock.mjs"])).toHaveLength(1);
});

test("Python fails outside docs/", () => {
  expect(pythonOnlyInDocs(["scripts/x.py", "docs/spikes/a/x.py"])).toEqual([
    "scripts/x.py: Python outside docs/ (Python is only for one-off docs/ scripts)",
  ]);
});

test("old names fail in the app", () => {
  expect(appVocabulary([{ path: "apps/web/src/a.ts", text: "const songs = 1" }])).toHaveLength(1);
  expect(appVocabulary([{ path: "apps/web/src/a.ts", text: "mixVersion" }])).toHaveLength(1);
  expect(appVocabulary([{ path: "apps/web/src/a.ts", text: "from('mix_versions')" }])).toHaveLength(1);
  expect(appVocabulary([{ path: "apps/web/src/a.ts", text: "mixdown, versions, tracks" }])).toEqual([]);
  expect(appVocabulary([{ path: "docs/a.md", text: "songs" }])).toEqual([]);
});

test("the service-role key fails in the app; prose about it passes", () => {
  expect(noServiceRole([{ path: "apps/web/src/a.ts", text: "process.env.SUPABASE_SERVICE_ROLE_KEY" }])).toHaveLength(1);
  expect(noServiceRole([{ path: "apps/web/src/a.ts", text: "process.env.SUPABASE_SECRET_KEY" }])).toHaveLength(1);
  expect(noServiceRole([{ path: "apps/web/src/a.ts", text: 'createClient(url, "sb_secret_abc")' }])).toHaveLength(1);
  expect(noServiceRole([{ path: "apps/web/src/a.ts", text: "// Never the service-role key." }])).toEqual([]);
});

test('"please" and "successfully" fail in the app', () => {
  expect(uiVoice([{ path: "apps/web/src/a.tsx", text: "Please try again" }])).toHaveLength(1);
  expect(uiVoice([{ path: "apps/web/src/a.tsx", text: "Saved successfully" }])).toHaveLength(1);
  expect(uiVoice([{ path: "apps/web/src/a.tsx", text: "Couldn't save. Try again." }])).toEqual([]);
});

test("denied packages fail in any workspace", () => {
  const pkg = (deps: Record<string, string>) => [{ path: "apps/web/package.json", text: JSON.stringify({ dependencies: deps }) }];
  expect(deniedDependencies(pkg({ "@vercel/kv": "1" }))).toEqual([
    "apps/web/package.json: @vercel/kv is a Vercel-only service (AGENTS.md hard boundaries)",
  ]);
  expect(deniedDependencies(pkg({ zustand: "1", "drizzle-orm": "1", "@radix-ui/react-dialog": "1" }))).toHaveLength(3);
  expect(deniedDependencies(pkg({ next: "16", "@supabase/supabase-js": "2" }))).toEqual([]);
});

test("the ADR index must match each file's status and list every ADR", () => {
  const index = (rows: string) => ({ path: "docs/adr/README.md", text: `| # | Decision | Status |\n|---|---|---|\n${rows}` });
  const adr = (n: string, status: string) => ({ path: `docs/adr/${n}-x.md`, text: `# ${n}. X\n\n- Status: ${status}\n` });
  expect(adrIndex([index("| [0001](0001-x.md) | X | Accepted (amended) |"), adr("0001", "Accepted")])).toEqual([]);
  expect(adrIndex([index("| [0001](0001-x.md) | X | Proposed |"), adr("0001", "Accepted (RG)")])).toEqual([
    'docs/adr/0001-x.md: status "Accepted" but the index says "Proposed"',
  ]);
  expect(adrIndex([index(""), adr("0002", "Proposed")])).toEqual(["docs/adr/0002-x.md: not in the docs/adr/README.md index"]);
  expect(adrIndex([index("| [0003](0003-x.md) | X | Accepted |")])).toEqual([
    "docs/adr/README.md: lists docs/adr/0003-x.md, which doesn't exist",
  ]);
});

test("broken relative Markdown links fail; URLs, anchors, code and GitHub pages pass", () => {
  const tracked = new Set(["README.md", "docs/a.md", "docs/adr/0001-x.md"]);
  const md = (text: string) => [{ path: "docs/a.md", text }];
  expect(markdownLinks(md("[x](adr/0001-x.md) [y](../README.md#top) [z](adr/) [w](#here)"), tracked)).toEqual([]);
  expect(markdownLinks(md("[x](https://example.com) [i](../../issues/1) `[c](nope.md)`"), tracked)).toEqual([]);
  expect(markdownLinks(md("ok\n[x](adr/0002-gone.md)"), tracked)).toEqual(["docs/a.md:2: broken link adr/0002-gone.md"]);
});

test("closing keywords may only name the branch's own issue", () => {
  expect(branchIssue("s16/708-checks")).toBe(708);
  expect(branchIssue("claude/thing")).toBeNull();
  expect(closingKeywords("PR body", "Closes #708. Part of #711, refs #705.", 708)).toEqual([]);
  expect(closingKeywords("PR body", "Closes #708, fixes #12", 708)).toHaveLength(1);
  for (const bad of ["close #1", "Closed #1", "FIXES: #1", "resolved rgildea/mixdown#1", "Fix https://github.com/o/r/issues/1"])
    expect(closingKeywords("PR title", bad, 708), bad).toHaveLength(1);
  // Words that only contain a keyword, or a keyword with no number, are fine.
  expect(closingKeywords("PR body", "Prefix #1; enclosed #2; fixed the bug in #3's code? no: fixed it", 708)).toHaveLength(0);
  expect(closingKeywords("PR body", "Closes #708", null)).toHaveLength(1);
});

test("an ADR whose decision changes needs a new Changelog row", () => {
  const adr = (body: string, rows: string[]) => `# 0001\n\n${body}\n\n## Changelog\n| Date | Change | Why |\n|---|---|---|\n${rows.join("\n")}\n`;
  const before = adr("We do A.", ["| 2026-01-01 | Created. | X |"]);
  expect(adrChangelog("docs/adr/0001-x.md", before, adr("We do B.", ["| 2026-01-01 | Created. | X |"]))).toHaveLength(1);
  expect(adrChangelog("docs/adr/0001-x.md", before, adr("We do B.", ["| 2026-01-01 | Created. | X |", "| 2026-02-01 | B. | Y |"]))).toEqual([]);
  // Only the Changelog changed (a typo in a row): fine.
  expect(adrChangelog("docs/adr/0001-x.md", before, adr("We do A.", ["| 2026-01-01 | Created! | X |"]))).toEqual([]);
});

test("personal emails fail in added lines; test, bot and app addresses pass", () => {
  const lines = (...t: string[]) => t.map((text, i) => ({ line: i + 1, text }));
  // Built at run time, so this file's own lines don't trip the PR check.
  const personal = ["jane.doe", "gmail.com"].join("@");
  expect(personalEmails("a.md", lines("ok", `mail ${personal}`))).toEqual([
    `a.md:2: email address ${personal} (public repo: use initials, no emails)`,
  ]);
  expect(personalEmails("a.md", lines("dev-w1@example.test", "noreply@anthropic.com", "noreply@perplexity.ai", "hello@mixdown.audio"))).toEqual([]);
});

test("a package version spec is not an email; an address on a country-code domain still is (#863)", () => {
  const lines = (...t: string[]) => t.map((text, i) => ({ line: i + 1, text }));
  // Built at run time, like the test above: main's rules judge this file's PR, and they flag these.
  const spec = (name: string, version: string) => [name, version].join("@");
  const specs = [`npx -y ${spec("modern-web-guidance", "1.0.5")} search`, spec("some-pkg", "2.10.3-beta.1"), spec("x", "1.2")];
  expect(personalEmails("a.md", lines(...specs))).toEqual([]);
  const personal = ["jane", "mail.co.uk"].join("@");
  expect(personalEmails("a.md", lines(`mail ${personal}.`))).toEqual([
    `a.md:1: email address ${personal} (public repo: use initials, no emails)`,
  ]);
});

test("every listed database function has its row in docs/database.md, and every row a listed function", () => {
  const test = `insert into documented_functions values
  ('private.helper(p uuid)'),
  ('private.touch()'),
  ('public.do_it(p_id uuid)');
create temp table documented_triggers (tbl text, name text);
insert into documented_triggers values ('public.t', 'x');`;
  const docs = (rows: string) => `# Database

## Triggers

| Trigger | Table | Function |
|---|---|---|
| \`t_touch\` | \`t\` | \`private.touch()\` (invoker) |

## Functions the app calls

| Function | Who |
|---|---|
${rows}

## Helpers (private schema)

| Function | Used by |
|---|---|
| \`helper(p)\` | policies |
| Trigger functions | the triggers above |
`;
  const files = (rows: string) => [
    { path: DB_RULES_TEST, text: test },
    { path: DB_DOCS, text: docs(rows) },
  ];
  expect(databaseDocs(files("| `do_it(p_id)` | authenticated |"))).toEqual([]);
  expect(databaseDocs(files("| `other(p_id)` | authenticated |"))).toEqual([
    `${DB_DOCS}: no row for public.do_it (add it under "Functions the app calls", "Helpers" or its trigger's row)`,
    `${DB_DOCS}: row for public.other, which ${DB_RULES_TEST} doesn't list (a dropped or renamed function?)`,
  ]);
  // A public function's row under Helpers doesn't count: the section says the schema.
  expect(databaseDocs(files("").map((f) => (f.path === DB_DOCS ? { ...f, text: f.text.replace("`helper(p)`", "`do_it(p_id)`") } : f))))
    .toHaveLength(3);
  expect(databaseDocs([{ path: DB_DOCS, text: docs("") }])).toEqual([`${DB_RULES_TEST} or ${DB_DOCS} is missing`]);
});

test("an added line with gitleaks' inline allow marker fails the PR", () => {
  const marker = "gitleaks" + ":allow";
  expect(gitleaksAllow("a.ts", [{ line: 3, text: `const key = "x"; // ${marker}` }])).toEqual([
    "a.ts:3: inline gitleaks allow marker (accepted findings go in .gitleaksignore)",
  ]);
  expect(gitleaksAllow("a.ts", [{ line: 3, text: "gitleaks runs over the PR's commits" }])).toEqual([]);
});
