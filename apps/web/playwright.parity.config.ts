import { defineConfig } from "@playwright/test";

// The database's CHECK constraints against the TypeScript rules (parity/, #780): Playwright's runner only, without the
// e2e globalSetup or webServer, but against the local stack's database (`npm run db:start`), which it reads through
// psql in the stack's container. CI runs it right after pgTAP.
export default defineConfig({
  testDir: "./parity",
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
});
