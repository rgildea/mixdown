// `scripts/flaky-tests.mts` (#1004): the test names CI puts in its comment on the PR.
import { expect, test } from "@playwright/test";
import { flakyTests } from "../scripts/flaky-tests.mts";

const spec = (title: string, ...statuses: string[]) => ({
  title,
  tests: statuses.map((status, i) => ({ status, projectName: ["chromium", "phone"][i] })),
});

test("names only the flaky tests, with their project, file and describe titles", () => {
  const file = "a.spec.ts";
  const suites = [
    {
      title: file,
      file,
      specs: [spec("passes", "expected"), spec("fails", "unexpected"), spec("flakes on a phone", "expected", "flaky")],
      suites: [{ title: "a group", file, specs: [spec("flakes", "flaky"), spec("is skipped", "skipped")] }],
    },
  ];
  expect(flakyTests({ suites })).toEqual(["[phone] a.spec.ts: flakes on a phone", "[chromium] a.spec.ts: a group › flakes"]);
});

test("a run with no flaky test gives an empty list", () => {
  expect(flakyTests({ suites: [{ title: "a.spec.ts", file: "a.spec.ts", specs: [spec("passes", "expected")] }] })).toEqual([]);
});
