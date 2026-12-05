import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // GATE TEST (#556, throwaway): ship the static ffmpeg binary with the one route that runs it. npm hoists it to the
  // monorepo root, two levels up from this project.
  outputFileTracingIncludes: {
    "/api/spike/ffmpeg": ["../../node_modules/ffmpeg-static/ffmpeg"],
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
