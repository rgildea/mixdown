import { defineConfig } from "@playwright/test";

// Pure-function tests: Playwright's runner only, without the e2e globalSetup (local stack) or webServer.
export default defineConfig({ testDir: "./unit" });
