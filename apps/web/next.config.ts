import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The audio worker's ffmpeg (ADR 0026, #455): a static binary from ffmpeg-static, hoisted to the monorepo root. Traced
  // into the worker route and into the /projects pages, whose finishUpload Server Action runs the worker in after().
  outputFileTracingIncludes: {
    "/api/audio/work": ["../../node_modules/ffmpeg-static/ffmpeg"],
    "/projects": ["../../node_modules/ffmpeg-static/ffmpeg"],
    "/projects/**": ["../../node_modules/ffmpeg-static/ffmpeg"],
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

export default nextConfig;
