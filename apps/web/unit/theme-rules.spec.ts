// The theme switch's cookie (#242). E2E (theme.spec.ts) proves the server renders the stored choice.
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseTheme, THEME_COOKIE, THEME_COOKIE_MAX_AGE, themeCookie, themeFromCookies } from "../src/lib/theme-rules";

test("parseTheme: the three choices, and Dark for anything else", () => {
  expect(parseTheme("dark")).toBe("dark");
  expect(parseTheme("light")).toBe("light");
  expect(parseTheme("system")).toBe("system");
  expect(parseTheme(undefined)).toBe("dark");
  expect(parseTheme(null)).toBe("dark");
  expect(parseTheme("")).toBe("dark");
  expect(parseTheme("Light")).toBe("dark"); // exact values only
  expect(parseTheme("toString")).toBe("dark");
  expect(parseTheme("light; Path=/")).toBe("dark");
});

test("themeFromCookies: the stored choice among other cookies, and Dark when it's missing or unknown", () => {
  expect(themeFromCookies(`${THEME_COOKIE}=light`)).toBe("light");
  expect(themeFromCookies(`a=1; ${THEME_COOKIE}=system; b=2`)).toBe("system");
  expect(themeFromCookies(`x${THEME_COOKIE}=light`)).toBe("dark"); // another cookie whose name ends the same
  expect(themeFromCookies(`${THEME_COOKIE}=Light`)).toBe("dark");
  expect(themeFromCookies("")).toBe("dark");
  expect(themeFromCookies("a=1")).toBe("dark");
});

test("themeCookie: the whole site for a year, Lax, and Secure on https", () => {
  expect(themeCookie("light", true)).toBe(`${THEME_COOKIE}=light; Path=/; Max-Age=${THEME_COOKIE_MAX_AGE}; SameSite=Lax; Secure`);
  expect(themeCookie("system", false)).toBe(`${THEME_COOKIE}=system; Path=/; Max-Age=${THEME_COOKIE_MAX_AGE}; SameSite=Lax`);
  expect(THEME_COOKIE_MAX_AGE).toBe(31_536_000);
});

test("globals.css: Light and System's light tokens are the same block, so the two never drift apart", () => {
  const css = readFileSync(path.join(__dirname, "../src/app/globals.css"), "utf8");
  const block = (start: string) => {
    const i = css.indexOf(start);
    expect(i, start).toBeGreaterThan(-1);
    const open = css.indexOf("{", i + start.length - 1);
    return css.slice(open, css.indexOf("}", open)).replace(/\s+/g, " ");
  };
  const light = block(':root[data-theme="light"] {');
  const system = block(':root[data-theme="system"] {');
  expect(light).toContain("--background:");
  expect(system).toBe(light);
});
