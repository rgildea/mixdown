// The A/B button (#651): where one press goes.
import { expect, test } from "@playwright/test";
import { abTarget } from "../src/lib/ab-rules";

// Picker order, top first: v3, v2, v1.
const order = ["v3", "v2", "v1"];

test.describe("abTarget", () => {
  test("goes to the one below the playing one before any switch", () => {
    expect(abTarget(order, "v3", null)).toBe("v2");
    expect(abTarget(order, "v2", null)).toBe("v1");
  });

  test("goes to the one above when the playing one is the bottom", () => {
    expect(abTarget(order, "v1", null)).toBe("v2");
  });

  test("goes back to the one heard just before", () => {
    expect(abTarget(order, "v1", "v3")).toBe("v3");
    expect(abTarget(order, "v3", "v1")).toBe("v1");
  });

  test("ignores a last-heard id that is the playing one", () => {
    expect(abTarget(order, "v3", "v3")).toBe("v2");
  });

  test("ignores a last-heard id no longer in the list (deleted)", () => {
    expect(abTarget(order, "v3", "gone")).toBe("v2");
  });

  test("is null with one entry, so the button hides", () => {
    expect(abTarget(["v1"], "v1", null)).toBeNull();
    expect(abTarget(["v1"], "v1", "v1")).toBeNull();
  });

  test("is null when the playing id isn't in the list and nothing was heard", () => {
    expect(abTarget(order, "other", null)).toBeNull();
  });

  test("is null for an empty list", () => {
    expect(abTarget([], "v1", "v2")).toBeNull();
  });
});
