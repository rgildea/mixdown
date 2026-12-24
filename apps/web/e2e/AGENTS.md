# Rules for E2E tests (`apps/web/e2e/`)

Loaded when you work in `apps/web/e2e/` (through `CLAUDE.md` beside this file). Run only the specs you changed
locally (`test:e2e` refuses the whole suite outside CI unless `E2E_ALL=1`); CI runs the whole suite.

- E2E keeps one test per rule proving the server enforces it (the tamper tests), not every edge case: edge cases of
  a pure function are unit tests in `apps/web/unit/`.
- 3 workers run in parallel, each signed in as its own users (`dev-w<N>@` / `dev2-w<N>@example.test`, `users.ts`):
  never assert global counts (all users, all anonymous users), scope assertions to the test's
  own track or browser.
- A rule only a global count or a timing budget can prove goes in a `*.serial.spec.ts` file (runs alone, after the
  rest).
- A file whose tests each set up their own data and add up to over ~30 s opts into
  `test.describe.configure({ mode: "parallel" })`, so they spread over the workers.
- `signIn()` reuses each user's first session in a worker; tests of the sign-in flow itself use `requestMagicLink()`.
- Light theme: the `mixdown-theme=light` cookie (`colorScheme` only matters under System).
- A test that checks where focus is in a dialog also runs in WebKit: tag it, `test("…", { tag: "@webkit" }, async …)`, unless it
  plays audio (#916, `docs/development.md`).
- `getByRole("alert")` also matches Next's route announcer; use text locators.
- Security rules are tested against the raw Supabase API too, not only through the UI (see `invites.spec.ts`).
- CI runs each test a PR adds or changes ten times without retries, copies side by side (#914). So a test must pass when
  its users already have data from an earlier copy. Try it first: `npx playwright test e2e/x.spec.ts:<line> --repeat-each 10`.
