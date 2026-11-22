// Share-link token shape (ADR 0005), checked by /s/[token] before any lookup. Matches the share_links.token
// check constraint.
import { expect, test } from "@playwright/test";
import { SHARE_TOKEN } from "../src/lib/share-token";

test("32 to 64 URL-safe base64 characters", () => {
  expect(SHARE_TOKEN.test("a".repeat(32))).toBe(true);
  expect(SHARE_TOKEN.test("a".repeat(64))).toBe(true);
  expect(SHARE_TOKEN.test("AZaz09_-".repeat(4))).toBe(true);
  expect(SHARE_TOKEN.test("a".repeat(31))).toBe(false);
  expect(SHARE_TOKEN.test("a".repeat(65))).toBe(false);
  expect(SHARE_TOKEN.test("")).toBe(false);
});

test("anything outside [A-Za-z0-9_-] is refused, including padding, slashes and whitespace", () => {
  const base = "a".repeat(40);
  for (const extra of ["=", "+", "/", ".", "%", " ", "é", "\0"]) {
    expect(SHARE_TOKEN.test(base + extra), JSON.stringify(extra)).toBe(false);
  }
  expect(SHARE_TOKEN.test(`${base}\n`)).toBe(false); // `$` doesn't match before a trailing newline without the m flag
  expect(SHARE_TOKEN.test(`\n${base}`)).toBe(false);
});
