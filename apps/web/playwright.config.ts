import path from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { leftToOtherPart } from "./e2e/parts";
import { runsWholeSuite } from "./e2e/whole-suite";

// Outside CI, a run of the whole suite needs E2E_ALL=1 (#719): it takes minutes, so agents run only the specs they
// changed and push, and CI runs everything. Only the runner checks: its workers load this file too.
if (!process.env.CI && process.env.E2E_ALL !== "1" && !process.env.TEST_WORKER_INDEX && runsWholeSuite(process.argv)) {
  throw new Error(
    "Refusing to run the whole E2E suite outside CI: name the spec files you changed (npm run test:e2e -- e2e/x.spec.ts), " +
      "or set E2E_ALL=1 to run everything on purpose.",
  );
}

// The files CI's other E2E job runs (#766). Nothing outside CI, where E2E_PART isn't set.
// E2E_PART=webkit runs only the tests tagged @webkit, in WebKit (#916): CI's third E2E job, or by hand (docs/development.md).
const inWebKit = process.env.E2E_PART === "webkit";
const otherPart = inWebKit ? [] : leftToOtherPart(path.join(__dirname, "e2e"), process.env.E2E_PART);

// E2E tests run against the LOCAL Supabase stack (`npm run db:start` from the repo root) and
// read magic-link emails from Mailpit. See docs/adr/0009-local-first-development.md.
export default defineConfig({
  testDir: "./e2e",
  // Files run in parallel; tests within a file stay in order, on one worker, unless the file opts in with
  // `test.describe.configure({ mode: "parallel" })` (the biggest files do, so no worker finishes alone, #446).
  fullyParallel: false,
  // Each worker has its own users (e2e/users.ts), so workers don't share sessions, data or the
  // one-email-per-second limit. Mailpit is shared, but tests look mail up by recipient. CI runners have 4 vCPUs.
  workers: 3,
  retries: process.env.CI ? 1 : 0,
  // CI: a broken run stops after 5 tests have failed (after their retry; flaky tests don't count) instead of running all
  // ~215 and their retries (#442). Locally every test runs, so one run shows everything that fails.
  maxFailures: process.env.CI ? 5 : 0,
  // CI: annotations on the PR, plus an HTML report the workflow uploads when a test fails or is flaky (fails, then
  // passes on its retry). The JSON results are how the workflow tells a flaky run apart (#421).
  reporter: process.env.CI
    ? [["github"], ["html", { open: "never" }], ["json", { outputFile: "test-results/results.json" }]]
    : "list",
  globalSetup: "./e2e/global-setup.ts",
  use: {
    baseURL: "http://localhost:3000",
    // A trace only for a test that failed once in CI (the retry records it), for the uploaded report.
    trace: process.env.CI ? "on-first-retry" : "off",
    // The page as it was when a test failed, in CI. The trace above is of the retry, which passes when a test is flaky,
    // so this screenshot is the only picture of the failure itself (#421).
    screenshot: process.env.CI ? "only-on-failure" : "off",
  },
  projects: inWebKit ? [
    { name: "webkit", grep: /@webkit/, testIgnore: /\.phone\.spec\.ts$/, use: { ...devices["Desktop Safari"] } },
    { name: "webkit-phone", grep: /@webkit/, testMatch: /\.phone\.spec\.ts$/, use: { ...devices["iPhone 13"] } },
  ] : [
    { name: "chromium", testIgnore: [/\.(serial|phone)\.spec\.ts$/, ...otherPart], use: { ...devices["Desktop Chrome"] } },
    // The listen page on a phone (#105): an iPhone's screen, touch and user agent, in Chromium. Runs alongside "chromium".
    { name: "phone", testMatch: /\.phone\.spec\.ts$/, testIgnore: otherPart, use: { ...devices["iPhone 13"], browserName: "chromium" } },
    // Tests that assert GLOBAL counts (all anonymous users) or a timing budget. They run after "chromium" has
    // finished, one at a time, when no other worker is creating users or using the CPUs. Run one alone with `--project serial --no-deps`.
    { name: "serial", testMatch: /\.serial\.spec\.ts$/, testIgnore: otherPart, dependencies: ["chromium"], workers: 1, use: { ...devices["Desktop Chrome"] } },
  ],
  // E2E_SERVER=start (set by the CI workflow, right after its build) tests the production build: no per-route
  // compile on first visit. Only that explicit flag, not `CI`, which other shells set: with a stale `.next` they'd
  // test old code. Locally the default stays `next dev`, so no rebuild is needed per change.
  webServer: {
    command: process.env.E2E_SERVER === "start" ? "npm run start" : "npm run dev",
    url: "http://localhost:3000",
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
