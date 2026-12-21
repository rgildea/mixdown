import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

const nextConfig: NextConfig = {
  // The audio worker's ffmpeg (ADR 0026, #455): a static binary from ffmpeg-static, hoisted to the monorepo root. Traced
  // into the worker route only: uploads and Try again start it with a request to that route, never in their own function.
  outputFileTracingIncludes: {
    "/api/audio/work": ["../../node_modules/ffmpeg-static/ffmpeg"],
  },
  // cacheComponents is intentionally off. Almost every page is per-request (ADR 0008).
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

// Sentry (ADR 0031, #735): uploads source maps when SENTRY_AUTH_TOKEN, SENTRY_ORG and SENTRY_PROJECT are set (the
// production build); without them the build only warns. Tracing, replay and the SDK's debug logging are left out of
// the bundle: errors only.
export default withSentryConfig(nextConfig, {
  silent: !process.env.CI,
  telemetry: false,
  suppressOnRouterTransitionStartWarning: true,
  bundleSizeOptimizations: {
    excludeDebugStatements: true,
    excludeTracing: true,
    excludeReplayIframe: true,
    excludeReplayShadowDom: true,
    excludeReplayWorker: true,
  },
});
