import { defineConfig } from "@playwright/test";

// The full-size preview encodes (encode/, #633): Playwright's runner only, like the unit tests, but on their own, one
// at a time, since each test takes minutes and measures a time budget. CI runs them in a separate job.
export default defineConfig({
  testDir: "./encode",
  workers: 1,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
});
