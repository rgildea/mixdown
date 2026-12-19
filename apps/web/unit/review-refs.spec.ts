import { expect, test } from "@playwright/test";
import { plainFindingRefs, plainResult } from "../scripts/review-refs.mts";

test("a finding number after a lead word becomes plain text", () => {
  expect(plainFindingRefs("Previous #1 [low] (the cited rule): fixed.")).toBe(
    "Previous finding 1 [low] (the cited rule): fixed.",
  );
  expect(plainFindingRefs("finding #2 is still open")).toBe("finding 2 is still open");
  expect(plainFindingRefs("The low #3 stays")).toBe("The low finding 3 stays");
  expect(plainFindingRefs("Earlier #4 was wrong")).toBe("Earlier finding 4 was wrong");
});

test("a list of finding numbers loses every #", () => {
  expect(plainFindingRefs("findings #1 and #2 are fixed")).toBe("findings 1 and 2 are fixed");
  expect(plainFindingRefs("Previous #1, #2 and #3: fixed")).toBe("Previous findings 1, 2 and 3: fixed");
});

test("a number tagged with a severity is a finding", () => {
  expect(plainFindingRefs("#2 [medium] is fixed")).toBe("finding 2 [medium] is fixed");
  expect(plainFindingRefs("- #1 (low): fixed")).toBe("- finding 1 (low): fixed");
});

test("real issue and PR references, hex colours and anchors are kept", () => {
  for (const text of [
    "the decision is left to #766",
    "the Sprint 18 epic #799",
    "merge of origin/main 9008b62 (#796)",
    "line-active is now #736d63",
    "see file.ts#L12",
    "Refs #801 [later]",
  ])
    expect(plainFindingRefs(text)).toBe(text);
});

test("every free-text field of a result is rewritten, other fields kept", () => {
  const finding = { severity: "low", confidence: "high", file: "a.ts", line: 3, status: "new" };
  const out = plainResult({
    summary: "Previous #1 fixed",
    findings: [{ ...finding, title: "Like #2 [low]", detail: "finding #2 again", fix: "see #766" }],
    resolved: ["Previous #1 [low]: fixed"],
    checked: ["low #2"],
    not_checked: ["#799 order"],
  });
  expect(out).toEqual({
    summary: "Previous finding 1 fixed",
    findings: [{ ...finding, title: "Like finding 2 [low]", detail: "finding 2 again", fix: "see #766" }],
    resolved: ["Previous finding 1 [low]: fixed"],
    checked: ["low finding 2"],
    not_checked: ["#799 order"],
  });
});
