# Rules for the app (`apps/web/`)

Loaded when you work in `apps/web/` (through `CLAUDE.md` beside this file). E2E rules: `e2e/AGENTS.md`.

## Next.js 16
- Server Components by default; Client Components only for interactivity.
- A change is saved by a Server Action that refreshes the page (ADR 0022).
- Pages must authorize themselves (`getCurrentUser()` / `getCurrentWorkspace()`); the `/projects` layout's check does
  not protect child pages. Server Actions too: they're public endpoints.
- `"use client"` goes only on files a Server Component imports (the server-to-client entry). A file imported only by
  client files is already client code: leave the directive off, or Next's plugin flags every callback prop as "not a
  Server Action" (`npm run lint:next`). Never rename a callback to `*Action` to silence it. Such a file starts with
  `import "client-only";` instead, so a Server Component importing it fails the build.
- Route protection lives in `src/proxy.ts` (Next.js 16's name for middleware). `NEXT_PUBLIC_*` env vars are inlined
  at build time; reference them literally.
- Use the current API of the version we're on, never a deprecated one.

## Audio and storage
- Audio goes browser to R2 directly via presigned PUT, and plays via presigned GET. The server only signs URLs after
  an RLS-checked ownership read (ADR 0003). Never stream audio through Next.js.
- R2 credentials are server-only: only `src/lib/r2.ts` (which imports `server-only`) may read them. Locally, audio
  goes to RustFS (`R2_ENDPOINT=http://127.0.0.1:55340`, started by `db:start`); hosted uses real R2 (no
  `R2_ENDPOINT`).
- Presigned PUTs must pass `signableHeaders` with every header storage must enforce (content-type, the SHA-256, and
  `if-none-match` on a retry's re-sign): the SDK signs only content-length by default. A new header the browser sends
  also goes in the bucket CORS (`infra/r2-cors.json` and `scripts/dev-storage.mjs`, both at the repo root), or
  browsers block the PUT; re-run
  the CORS set before merging (`docs/development.md`).

## UI
- Follow the "Control room" design system (`docs/design-system.md`): semantic tokens in `globals.css` and our own
  components in `src/components/ui/`, never raw palette shades, hex values or one-off button styles. One amber
  `primary` action per view (`Button` defaults to `secondary`); timecodes, links and file names in mono; lines, not
  shadows; dark (the default) and light both defined and checked.
- Names in the app's own words: track and version, never song or mix (ADR 0024).

## Code
- A short doc comment on each exported function: what and why, not how. Other comments only for a non-obvious why
  (a browser quirk, the issue that taught it).
- Every edge case of a pure function in `src/lib` (the `*-rules.ts` modules, `safe-next.ts`, …) gets a unit test in
  `unit/`.
- A new script (and its helpers) goes in `scripts/` as `.mts`, so `typecheck` covers it and Node runs it as is
  (`node scripts/x.mts`, Node 22.18+). Import types with `import type` and local files with their real extension
  (`./helper.mts`). A script can't import `src/` code (it uses `@/` and no extensions); if one needs that logic, ask
  Ryan rather than copy it. JavaScript only where a tool or the browser loads it as is (`eslint.config.mjs`,
  `public/zip-sw.js`); `.mjs` scripts stay until a story changes them anyway.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
