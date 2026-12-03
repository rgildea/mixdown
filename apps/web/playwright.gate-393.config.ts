import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config";

// GATE #393 (not for merge): the playback-through-refresh tests in WebKit (Safari's engine) and Chromium.
// npx playwright test --config playwright.gate-393.config.ts
export default defineConfig({
  ...base,
  projects: [
    { name: "webkit", testMatch: /gate-393\.spec\.ts$/, use: { ...devices["Desktop Safari"] } },
    { name: "webkit-iphone", testMatch: /gate-393\.spec\.ts$/, use: { ...devices["iPhone 13"] } },
    { name: "chromium", testMatch: /gate-393\.spec\.ts$/, use: { ...devices["Desktop Chrome"] } },
  ],
});
