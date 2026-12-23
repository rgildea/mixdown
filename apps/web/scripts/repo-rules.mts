// The repo's mechanical rules as pure functions (#708): each takes file paths and contents and returns the problems it
// finds, one line each. `check-repo.mts` runs the file rules over the tracked tree (`npm run check`, CI's Rules job);
// `check-pr.mts` runs the PR rules over a pull request's title, body, commits and diff; `check-emails.mts` runs the
// email rule over the branch you are working on (`npm run check`, #875). Unit tests: `unit/repo-rules.spec.ts`.
// A rule here replaces a sentence in AGENTS.md: when you change one, keep the "Checked by" list in `docs/development.md`
// true.

/** One tracked file: its repo-relative path and, for text files the rules read, its contents. */
export type RepoFile = { path: string; text: string };

/** Emoji drawn as pictures: characters with emoji presentation, or any character forced to it by U+FE0F. */
const EMOJI = /\p{Emoji_Presentation}|\uFE0F/u;

/** Where emojis are refused: code, UI copy and docs. Unit tests keep theirs: they are test data for Unicode handling. */
const EMOJI_SCOPE = /^(apps\/web\/(src|e2e|scripts)\/|supabase\/|\.github\/|\.claude\/)|\.md$/;

/** Lines of `text` that hold an emoji, as `path:line`. */
export function emojiLines(path: string, text: string): string[] {
  return text.split("\n").flatMap((line, i) => (EMOJI.test(line) ? [`${path}:${i + 1}`] : []));
}

/** No emojis in code, UI copy or docs (AGENTS.md hard boundary). */
export function noEmojis(files: RepoFile[]): string[] {
  return files
    .filter((f) => EMOJI_SCOPE.test(f.path))
    .flatMap((f) => emojiLines(f.path, f.text).map((at) => `${at}: emoji (no emojis in code, UI copy or docs)`));
}

/** E2E specs get their users from `e2e/users.ts`, one pair per worker; a literal `dev@` signs every worker in as one user. */
export function noHardcodedDevUser(files: RepoFile[]): string[] {
  return files
    .filter((f) => /^apps\/web\/e2e\/.+\.ts$/.test(f.path) && f.path !== "apps/web/e2e/users.ts")
    .flatMap((f) =>
      f.text.split("\n").flatMap((line, i) =>
        /\bdev2?@/.test(line) ? [`${f.path}:${i + 1}: literal dev@ user (import DEV or DEV2 from e2e/users.ts)`] : [],
      ),
    );
}

/** JavaScript files a tool or the browser loads as is, plus the `.mjs` scripts written before the TypeScript rule. */
export const JS_ALLOWED = new Set([
  "apps/web/eslint.config.mjs",
  "apps/web/public/zip-sw.js",
  "apps/web/scripts/next-ts-check.mjs",
  "scripts/dev-seed-users.mjs",
  "scripts/dev-storage.mjs",
  "scripts/favicon.mjs",
  "scripts/invite.mjs",
  "scripts/r2-put-checks.mjs",
  // One-off mockup and spike scripts written before the TypeScript rule (#662); they don't change again.
  "docs/specs/141-reference-tracks/scripts/mock.mjs",
  "docs/specs/190-mastering-stats/scripts/shoot.mjs",
  "docs/specs/226-player-facelift/scripts/common.mjs",
  "docs/specs/226-player-facelift/scripts/compare.mjs",
  "docs/specs/226-player-facelift/scripts/player.mjs",
  "docs/specs/226-player-facelift/scripts/theme-single-record.mjs",
  "docs/specs/398-design-audit/scripts/mock.mjs",
  "docs/specs/398-design-audit/scripts/more-comments.mjs",
  "docs/specs/398-design-audit/scripts/shots.mjs",
  "docs/specs/399-full-width/scripts/comments-link.mjs",
  "docs/specs/399-full-width/scripts/compare.mjs",
  "docs/specs/399-full-width/scripts/mock.mjs",
  "docs/specs/492-help-page/scripts/shoot.mjs",
  "docs/specs/505-file-info/scripts/shoot.mjs",
  "docs/specs/526-horizontal-meter/scripts/mock.mjs",
  "docs/specs/528-delivery/scripts/common.mjs",
  "docs/specs/528-delivery/scripts/fragments.mjs",
  "docs/specs/528-delivery/scripts/mock.mjs",
  "docs/specs/538-share-flow/scripts/mock.mjs",
  "docs/specs/538-share-flow/scripts/relink.mjs",
  "docs/specs/538-share-flow/scripts/walk.mjs",
  "docs/specs/539-client-review-flow/scripts/mock.mjs",
  "docs/specs/539-client-review-flow/scripts/probe.mjs",
  "docs/specs/539-client-review-flow/scripts/walk.mjs",
  "docs/specs/541-delivery-flow/scripts/mock.mjs",
  "docs/specs/541-delivery-flow/scripts/rerelease.mjs",
  "docs/specs/541-delivery-flow/scripts/walk.mjs",
  "docs/specs/541-delivery-flow/scripts/walk2.mjs",
  "docs/specs/556-processing/bench/build.mjs",
  "docs/specs/573-storage-cap/scripts/mock.mjs",
  "docs/specs/609-gapless/scripts/mock.mjs",
  "docs/specs/94-mark-paid/scripts/shots.js",
  "docs/spikes/2026-11-21-loudness-waveform/loudness.mjs",
  "docs/spikes/2026-11-21-loudness-waveform/render.mjs",
  "docs/spikes/2026-11-28-playback/encode-worker.js",
  "docs/spikes/2026-11-28-playback/flac-writer.js",
  "docs/spikes/2026-11-28-playback/make-test-audio.mjs",
  "docs/spikes/2026-11-28-playback/run-chromium.mjs",
  "docs/spikes/2026-11-28-playback/serve.mjs",
  "docs/spikes/2026-12-12-gapless/run-probe.mjs",
  "docs/spikes/2026-12-12-gapless/run-safari.mjs",
  "docs/spikes/2026-12-12-gapless/serve.mjs",
]);

/**
 * New code is TypeScript (`.ts`, `.tsx`, `.mts`); a new `.js`, `.mjs` or `.cjs` file fails unless listed above or
 * vendored under `apps/web/public/vendor/` (third-party builds kept byte-identical).
 */
export function typeScriptOnly(paths: string[]): string[] {
  return paths
    .filter((p) => /\.(c|m)?js$/.test(p) && !JS_ALLOWED.has(p) && !p.startsWith("apps/web/public/vendor/"))
    .map((p) => `${p}: JavaScript file (new code is TypeScript: .ts, .tsx or .mts)`);
}

/** Python only for one-off scripts under `docs/`. */
export function pythonOnlyInDocs(paths: string[]): string[] {
  return paths
    .filter((p) => p.endsWith(".py") && !p.startsWith("docs/"))
    .map((p) => `${p}: Python outside docs/ (Python is only for one-off docs/ scripts)`);
}

/** Old names ADR 0024 retired, in any case or spelling (`song`, `songs`, `mix_version`, `mixVersion`, `mix-version`). */
const OLD_NAMES = /\bsongs?\b|mix[_-]?versions?/i;

/** The app says track and version, never song or mix version (ADR 0024). */
export function appVocabulary(files: RepoFile[]): string[] {
  return files
    .filter((f) => f.path.startsWith("apps/web/src/"))
    .flatMap((f) =>
      f.text.split("\n").flatMap((line, i) => {
        const m = OLD_NAMES.exec(line);
        return m ? [`${f.path}:${i + 1}: "${m[0]}" (the app says track and version, ADR 0024)`] : [];
      }),
    );
}

/** No key that bypasses RLS in the app (the service-role key, or a `sb_secret_` secret key): all data access uses the user's session. */
export function noServiceRole(files: RepoFile[]): string[] {
  return files
    .filter((f) => f.path.startsWith("apps/web/src/"))
    .flatMap((f) =>
      f.text.split("\n").flatMap((line, i) =>
        /SERVICE_ROLE|service_role|serviceRole|SECRET_KEY|secretKey|sb_secret_/.test(line)
          ? [`${f.path}:${i + 1}: service role (all data access uses the user's session and RLS)`]
          : [],
      ),
    );
}

/** UI words the voice rules refuse (`docs/design-system.md`, Voice). */
const BANNED_UI_WORDS = /\b(please|successfully)\b/i;

/** No "please" or "successfully" in the app's code or copy. */
export function uiVoice(files: RepoFile[]): string[] {
  return files
    .filter((f) => f.path.startsWith("apps/web/src/"))
    .flatMap((f) =>
      f.text.split("\n").flatMap((line, i) => {
        const m = BANNED_UI_WORDS.exec(line);
        return m ? [`${f.path}:${i + 1}: "${m[0]}" (voice: no "please" or "successfully")`] : [];
      }),
    );
}

/** Packages the stack refuses, by why: Vercel-only services, state libraries, ORMs and component libraries. */
export const DENIED_PACKAGES: Record<string, RegExp> = {
  "a Vercel-only service": /^@vercel\/(kv|blob|edge-config|postgres)$/,
  "a state library": /^(redux|@reduxjs\/.+|react-redux|zustand|jotai|mobx|mobx-react(-lite)?|recoil|valtio|xstate|@xstate\/.+)$/,
  "an ORM": /^(prisma|@prisma\/.+|drizzle-orm|typeorm|sequelize|@mikro-orm\/.+|kysely|objection)$/,
  "a component library":
    /^(@mui\/.+|antd|@chakra-ui\/.+|@mantine\/.+|react-bootstrap|@radix-ui\/.+|@headlessui\/.+|@nextui-org\/.+|@heroui\/.+|daisyui|flowbite(-react)?|primereact|@ark-ui\/.+)$/,
};

/** No dependency the stack refuses, in any workspace's package.json. */
export function deniedDependencies(files: RepoFile[]): string[] {
  return files
    .filter((f) => /(^|\/)package\.json$/.test(f.path) && !f.path.includes("node_modules/"))
    .flatMap((f) => {
      const pkg = JSON.parse(f.text) as Record<string, Record<string, string> | undefined>;
      const names = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"].flatMap((k) =>
        Object.keys(pkg[k] ?? {}),
      );
      return names.flatMap((name) =>
        Object.entries(DENIED_PACKAGES)
          .filter(([, re]) => re.test(name))
          .map(([why]) => `${f.path}: ${name} is ${why} (AGENTS.md hard boundaries)`),
      );
    });
}

/** The first word of an ADR status: Proposed, Accepted or Superseded. */
function statusWord(status: string): string {
  return status.trim().split(/[\s(.,]/)[0];
}

/** The ADR index (`docs/adr/README.md`) lists every ADR once, with the status its file's `- Status:` line says. */
export function adrIndex(files: RepoFile[]): string[] {
  const index = files.find((f) => f.path === "docs/adr/README.md");
  if (!index) return ["docs/adr/README.md: missing"];
  const rows = new Map<string, string>();
  const problems: string[] = [];
  for (const m of index.text.matchAll(/^\| \[(\d{4})\]\(([^)]+)\) \|.*\| ([^|]+) \|\s*$/gm)) {
    const file = `docs/adr/${m[2]}`;
    if (rows.has(file)) problems.push(`docs/adr/README.md: ${m[1]} is listed twice`);
    rows.set(file, m[3]);
  }
  for (const f of files.filter((f) => /^docs\/adr\/(archive\/)?\d{4}-.+\.md$/.test(f.path))) {
    const fileStatus = /^- Status: (.+)$/m.exec(f.text)?.[1];
    if (!fileStatus) {
      problems.push(`${f.path}: no "- Status:" line`);
      continue;
    }
    const listed = rows.get(f.path);
    if (listed === undefined) problems.push(`${f.path}: not in the docs/adr/README.md index`);
    else if (statusWord(listed) !== statusWord(fileStatus))
      problems.push(`${f.path}: status "${statusWord(fileStatus)}" but the index says "${statusWord(listed)}"`);
    rows.delete(f.path);
  }
  for (const file of rows.keys()) problems.push(`docs/adr/README.md: lists ${file}, which doesn't exist`);
  return problems;
}

/** Relative links in Markdown files point at a tracked file or folder. Links that climb out of the repo are GitHub's own pages. */
export function markdownLinks(files: RepoFile[], tracked: Set<string>): string[] {
  const folders = new Set([...tracked].flatMap((p) => p.split("/").slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join("/"))));
  return files
    .filter((f) => f.path.endsWith(".md"))
    .flatMap((f) => {
      // Code blocks and inline code can show link syntax without being links.
      const text = f.text.replace(/```[\s\S]*?```/g, (b) => b.replace(/[^\n]/g, " ")).replace(/`[^`\n]*`/g, (c) => " ".repeat(c.length));
      return text.split("\n").flatMap((line, i) =>
        [...line.matchAll(/\]\(<?([^)\s>]+)>?(?:\s+"[^"]*")?\)/g)].flatMap((m) => {
          const target = m[1].split("#")[0];
          if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target)) return [];
          const resolved = resolve(f.path, decodeURIComponent(target));
          if (resolved === null || tracked.has(resolved) || folders.has(resolved)) return [];
          return [`${f.path}:${i + 1}: broken link ${m[1]}`];
        }),
      );
    });
}

/** `target` relative to the folder of `from`, as a repo path; null when it climbs above the repo root. */
function resolve(from: string, target: string): string | null {
  const parts = target.startsWith("/") ? [] : from.split("/").slice(0, -1);
  for (const seg of target.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(seg);
  }
  return parts.join("/");
}

/** The pgTAP test that holds the documented function list, and the page that documents each function. */
export const DB_RULES_TEST = "supabase/tests/database/database_rules.test.sql";
export const DB_DOCS = "docs/database.md";

/** The `## heading` section of a Markdown text, up to the next `## ` heading. */
function section(text: string, heading: string): string {
  const at = text.indexOf(`\n## ${heading}\n`);
  if (at < 0) return "";
  const rest = text.slice(at + heading.length + 5);
  const end = rest.search(/^## /m);
  return end < 0 ? rest : rest.slice(0, end);
}

/**
 * Every function in the pgTAP list (which the test proves equals the database's) has its row in `docs/database.md`,
 * and every row names a listed function (#719): "Functions the app calls" rows are `public`, "Helpers" rows `private`,
 * and a trigger function is documented by its trigger's row naming it (`private.name()`).
 */
export function databaseDocs(files: RepoFile[]): string[] {
  const test = files.find((f) => f.path === DB_RULES_TEST)?.text;
  const docs = files.find((f) => f.path === DB_DOCS)?.text;
  if (test === undefined || docs === undefined) return [`${DB_RULES_TEST} or ${DB_DOCS} is missing`];
  const listStart = test.indexOf("insert into documented_functions values");
  const list = test.slice(listStart, test.indexOf(";", listStart));
  const listed = new Set([...list.matchAll(/\('((?:public|private)\.\w+)\(/g)].map((m) => m[1]));
  const rowNames = (heading: string, schema: string) =>
    [...section(docs, heading).matchAll(/^\| `(\w+)\(/gm)].map((m) => `${schema}.${m[1]}`);
  const rows = new Set([...rowNames("Functions the app calls", "public"), ...rowNames("Helpers (private schema)", "private")]);
  const triggerFunctions = new Set([...section(docs, "Triggers").matchAll(/`(private\.\w+)\(/g)].map((m) => m[1]));
  if (listed.size === 0 || rows.size === 0) return [`${DB_RULES_TEST} or ${DB_DOCS}: couldn't find the function list or rows`];
  return [
    ...[...listed]
      .filter((fn) => !rows.has(fn) && !triggerFunctions.has(fn))
      .map((fn) => `${DB_DOCS}: no row for ${fn} (add it under "Functions the app calls", "Helpers" or its trigger's row)`),
    ...[...rows]
      .filter((fn) => !listed.has(fn))
      .map((fn) => `${DB_DOCS}: row for ${fn}, which ${DB_RULES_TEST} doesn't list (a dropped or renamed function?)`),
  ];
}

// ---- Pull request rules -------------------------------------------------------------------------------------------

/** GitHub's closing keywords, then an issue: `#N`, `owner/repo#N` or an issue URL. */
const CLOSING = /\b(close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b:?\s+(?:[\w.-]+\/[\w.-]+#|https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/|#)(\d+)/gi;

/** The issue a story branch is for: `s16/708-checks` is #708. Null for any other branch. */
export function branchIssue(branch: string): number | null {
  const m = /^s\d+\/(\d+)-/.exec(branch);
  return m ? Number(m[1]) : null;
}

/** A closing keyword may only name the branch's own issue; any other number gets "Refs" or "Part of". */
export function closingKeywords(where: string, text: string, ownIssue: number | null): string[] {
  return [...text.matchAll(CLOSING)]
    .filter((m) => Number(m[2]) !== ownIssue)
    .map((m) => `${where}: "${m[0]}" would close #${m[2]} (only this branch's issue${ownIssue ? `, #${ownIssue},` : ""} may follow a closing word; use "Refs" or "Part of")`);
}

/** One ADR file's text split at its `## Changelog` heading: the body above, and the table rows below. */
function adrParts(text: string): { body: string; rows: Set<string> } {
  const at = text.search(/^## Changelog\s*$/m);
  const body = at < 0 ? text : text.slice(0, at);
  const rows = at < 0 ? [] : text.slice(at).split("\n").filter((l) => /^\|/.test(l) && !/^\|[\s|:-]+\|$/.test(l));
  return { body: body.trim(), rows: new Set(rows.map((r) => r.trim())) };
}

/** An ADR whose body changed adds a row to its `## Changelog` (docs/adr/README.md). */
export function adrChangelog(path: string, before: string, after: string): string[] {
  const old = adrParts(before);
  const now = adrParts(after);
  if (old.body === now.body) return [];
  if (!/^## Changelog\s*$/m.test(after)) return [`${path}: no "## Changelog" section`];
  if ([...now.rows].some((r) => !old.rows.has(r))) return [];
  return [`${path}: the decision changed but its ## Changelog has no new row (date, what changed, why)`];
}

/**
 * Email addresses that are not personal: test domains, GitHub and bot noreply addresses (the Claude and Perplexity
 * co-author trailers), and the app's own domain.
 */
const SAFE_EMAIL = /@(example\.(test|com|org|net)|[\w.-]+\.example|localhost|users\.noreply\.github\.com|anthropic\.com|perplexity\.ai|mixdown\.audio|github\.com)$/i;

/** Added lines must not hold a personal email address (the repo is public: use initials). */
export function personalEmails(path: string, addedLines: { line: number; text: string }[]): string[] {
  return addedLines.flatMap(({ line, text }) =>
    // The top-level domain is letters, so a package pinned to a version (#863) isn't an address.
    [...text.matchAll(/[\w.+-]+@[\w-]+(\.[\w-]+)*\.[a-z]{2,}\b/gi)]
      .filter((m) => !SAFE_EMAIL.test(m[0]))
      .map((m) => `${path}:${line}: email address ${m[0]} (public repo: use initials, no emails)`),
  );
}

/** gitleaks skips a line marked with its inline allow comment, so an added one would hide a secret from the scan. */
const GITLEAKS_ALLOW = new RegExp("gitleaks" + ":allow", "i");

/** No added line carries gitleaks' inline allow marker: an accepted finding goes in `.gitleaksignore` (#326, #719). */
export function gitleaksAllow(path: string, addedLines: { line: number; text: string }[]): string[] {
  return addedLines
    .filter(({ text }) => GITLEAKS_ALLOW.test(text))
    .map(({ line }) => `${path}:${line}: inline gitleaks allow marker (accepted findings go in .gitleaksignore)`);
}
