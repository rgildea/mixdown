// Post-login destinations (login form and /auth/callback): same-site paths only, never another site.
import { expect, test } from "@playwright/test";
import { safeNext } from "../src/lib/safe-next";

test("same-site paths pass through unchanged, query and hash included", () => {
  expect(safeNext("/projects/123")).toBe("/projects/123");
  expect(safeNext("/review/abc?t=83#c1")).toBe("/review/abc?t=83#c1");
  expect(safeNext("/")).toBe("/");
});

test("missing or empty destinations use the fallback", () => {
  expect(safeNext(null)).toBe("/projects");
  expect(safeNext(undefined)).toBe("/projects");
  expect(safeNext("")).toBe("/projects");
  expect(safeNext(null, "/profile")).toBe("/profile");
});

test("absolute URLs and bare paths are refused", () => {
  for (const next of ["https://evil.example", "http://evil.example/projects", "javascript:alert(1)", "projects", "evil.example"]) {
    expect(safeNext(next), next).toBe("/projects");
  }
});

test("protocol-relative URLs are refused, however they're spelled", () => {
  const tricks = [
    "//evil.example",
    "/\\evil.example", // the URL parser reads "\" as "/"
    "/\t/evil.example", // tabs and newlines are dropped before parsing
    "/\n/evil.example",
    "/\r\n/evil.example",
    "\t//evil.example",
  ];
  for (const next of tricks) expect(safeNext(next), JSON.stringify(next)).toBe("/projects");
});

test("lookalikes that stay on this site are allowed", () => {
  // These resolve to a path on our own origin, so they're harmless (at worst a 404).
  expect(safeNext("/%2F/evil.example")).toBe("/%2F/evil.example");
  expect(safeNext("/projects?next=//evil.example")).toBe("/projects?next=//evil.example");
  expect(new URL(safeNext("/.//evil.example"), "https://mixdown.example").host).toBe("mixdown.example");
});
