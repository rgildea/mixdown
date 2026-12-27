// Which base URL share links use (#108, ADR 0005). Pure function: `npm run test:unit` (no browser, stack or dev server).
import { expect, test } from "@playwright/test";
import { pickSignInOrigin, pickSiteUrl } from "../src/lib/site-url-rules";

const PROD = "https://mixdown.example";
const vercel = { VERCEL_PROJECT_PRODUCTION_URL: "mixdown.example", NODE_ENV: "production" };

test("a Vercel preview links to its own deployment, even with the production URL configured", () => {
  const env = { ...vercel, NEXT_PUBLIC_SITE_URL: PROD, VERCEL_ENV: "preview", VERCEL_URL: "mixdown-abc123.vercel.app" };
  expect(pickSiteUrl(env)).toBe("https://mixdown-abc123.vercel.app");
});

test("Vercel production uses the configured URL, not the deployment URL", () => {
  const env = { ...vercel, NEXT_PUBLIC_SITE_URL: `${PROD}/`, VERCEL_ENV: "production", VERCEL_URL: "mixdown-abc123.vercel.app" };
  expect(pickSiteUrl(env)).toBe(PROD);
});

test("Vercel production with a missing or localhost URL falls back to the production domain", () => {
  const env = { ...vercel, VERCEL_ENV: "production", VERCEL_URL: "mixdown-abc123.vercel.app" };
  expect(pickSiteUrl(env)).toBe(PROD);
  expect(pickSiteUrl({ ...env, NEXT_PUBLIC_SITE_URL: "http://localhost:3000" })).toBe(PROD);
});

test("local development keeps the localhost URL", () => {
  expect(pickSiteUrl({ NEXT_PUBLIC_SITE_URL: "http://localhost:3000", NODE_ENV: "development" })).toBe(
    "http://localhost:3000",
  );
  expect(pickSiteUrl({ NODE_ENV: "development" })).toBe("http://localhost:3000");
});

test("a production build with no URL configured fails instead of linking to localhost", () => {
  expect(() => pickSiteUrl({ NODE_ENV: "production" })).toThrow("No site URL configured");
});

test("a sign-in email from a preview links to the branch's address, wherever the person was (#757)", () => {
  const env = { VERCEL_ENV: "preview", VERCEL_BRANCH_URL: "mixdown-git-s1-x.vercel.app", NEXT_PUBLIC_SITE_URL: PROD };
  expect(pickSignInOrigin(env, "https://mixdown-abc123.vercel.app")).toBe("https://mixdown-git-s1-x.vercel.app");
});

test("everywhere else a sign-in email links to the origin the person is on", () => {
  const env = { VERCEL_ENV: "production", VERCEL_BRANCH_URL: "mixdown-git-main.vercel.app", NEXT_PUBLIC_SITE_URL: PROD };
  expect(pickSignInOrigin(env, PROD)).toBe(PROD);
  expect(pickSignInOrigin({}, "http://localhost:3000")).toBe("http://localhost:3000");
});

test("a sign-in email's origin falls back: no branch address on the preview, no Origin header", () => {
  expect(pickSignInOrigin({ VERCEL_ENV: "preview" }, "https://mixdown-abc123.vercel.app")).toBe("https://mixdown-abc123.vercel.app");
  expect(pickSignInOrigin({ NEXT_PUBLIC_SITE_URL: PROD }, null)).toBe(PROD);
  expect(pickSignInOrigin({}, null)).toBe("http://localhost:3000");
});
