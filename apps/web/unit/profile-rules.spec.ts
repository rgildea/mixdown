// Display name rules (ADR 0011, #70), shared by the profile form and saveProfile.
import { expect, test } from "@playwright/test";
import { MAX_NAME } from "../src/lib/comment-rules";
import { checkDisplayName } from "../src/lib/profile-rules";

test("a name is trimmed", () => {
  expect(checkDisplayName("  R.G.  ")).toEqual({ name: "R.G." });
  expect(checkDisplayName("a".repeat(MAX_NAME))).toEqual({ name: "a".repeat(MAX_NAME) });
});

test("blank, missing or non-string names are refused", () => {
  for (const input of ["", "   ", "\n\t", null, undefined, 42, ["R.G."]]) {
    expect(checkDisplayName(input), JSON.stringify(input)).toEqual({ error: "Enter the name clients will see." });
  }
});

test("names over the comment-name limit are refused", () => {
  expect(checkDisplayName("a".repeat(MAX_NAME + 1))).toEqual({ error: "Keep your name under 80 characters." });
});
