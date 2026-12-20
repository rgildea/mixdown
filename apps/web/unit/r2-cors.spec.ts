// The two hosted buckets' CORS files (#209): production's `infra/r2-cors.json` and the previews'
// `infra/r2-cors-preview.json` must allow the same methods and headers, or an upload header added to one file works
// in one environment and is blocked in the other. Only the origins differ: previews never allow a production origin.
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";

type CorsRule = {
  allowed: { origins: string[]; methods: string[]; headers: string[] };
  exposeHeaders: string[];
  maxAgeSeconds: number;
};
const rule = (file: string): CorsRule => {
  const { rules } = JSON.parse(readFileSync(path.join(__dirname, "../../../infra", file), "utf8")) as { rules: CorsRule[] };
  expect(rules).toHaveLength(1);
  return rules[0];
};
const production = rule("r2-cors.json");
const preview = rule("r2-cors-preview.json");

test("production and preview buckets allow the same methods and headers", () => {
  expect(preview.allowed.methods).toEqual(production.allowed.methods);
  expect(preview.allowed.headers).toEqual(production.allowed.headers);
  expect(preview.exposeHeaders).toEqual(production.exposeHeaders);
  expect(preview.maxAgeSeconds).toBe(production.maxAgeSeconds);
});

test("the preview bucket allows localhost and vercel.app, never a production origin", () => {
  expect(preview.allowed.origins).toEqual(["http://localhost:3000", "https://*.vercel.app"]);
  for (const origin of preview.allowed.origins) expect(production.allowed.origins).toContain(origin);
});
