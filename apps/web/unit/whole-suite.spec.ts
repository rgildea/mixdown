import { expect, test } from "@playwright/test";
import { runsWholeSuite } from "../e2e/whole-suite";

const cli = (...args: string[]) => ["/usr/bin/node", "node_modules/.bin/playwright", "test", ...args];

test("a run with no filter is the whole suite, with or without options", () => {
  expect(runsWholeSuite(cli())).toBe(true);
  expect(runsWholeSuite(cli("--project", "chromium", "--workers", "2", "--headed"))).toBe(true);
  expect(runsWholeSuite(cli("--project", "chromium", "phone", "--retries=1"))).toBe(true);
  expect(runsWholeSuite(cli("-u", "all"))).toBe(true);
  expect(runsWholeSuite(cli("--trace", "on"))).toBe(true);
  expect(runsWholeSuite(cli("--debug", "inspector", "-x"))).toBe(true);
  // An option this list doesn't know swallows the next word, so the guard refuses rather than lets it through.
  expect(runsWholeSuite(cli("--some-new-option", "value"))).toBe(true);
});

test("a file filter, grep, last-failed, only-changed or list runs a part", () => {
  expect(runsWholeSuite(cli("e2e/comments.spec.ts"))).toBe(false);
  expect(runsWholeSuite(cli("--project", "serial", "--no-deps", "e2e/client-share.serial.spec.ts"))).toBe(false);
  expect(runsWholeSuite(cli("--project", "chromium", "--", "comments"))).toBe(false);
  expect(runsWholeSuite(cli("-g", "resolve"))).toBe(false);
  expect(runsWholeSuite(cli("--grep=resolve"))).toBe(false);
  expect(runsWholeSuite(cli("--last-failed"))).toBe(false);
  expect(runsWholeSuite(cli("--only-changed=main"))).toBe(false);
  expect(runsWholeSuite(cli("--list"))).toBe(false);
  expect(runsWholeSuite(cli("-u", "e2e/comments.spec.ts"))).toBe(false);
  expect(runsWholeSuite(cli("--debug", "e2e/comments.spec.ts"))).toBe(false);
  expect(runsWholeSuite(cli("--headed", "comments"))).toBe(false);
});

test("anything but `playwright test` isn't a suite run", () => {
  expect(runsWholeSuite(["/usr/bin/node", "node_modules/.bin/playwright", "show-report"])).toBe(false);
});
