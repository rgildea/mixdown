import { expect, test } from "@playwright/test";
import { rangeFromDrag } from "@/lib/comment-rules";
import { atLoopEnd, fitsVersion, LOOP_EDGE_MS, outsideRange } from "@/lib/loop-rules";

const chorus = { atMs: 42_000, endMs: 58_000 };

test("a range fits a version that is long enough for it", () => {
  expect(fitsVersion(chorus, 100_000)).toBe(true);
  expect(fitsVersion(chorus, 58_000)).toBe(true); // ends exactly at the end of the mix
  expect(fitsVersion(chorus, 57_999)).toBe(false);
  expect(fitsVersion(chorus, null)).toBe(false); // no stored duration, no ranges (ADR 0013)
});

test("a range shares the comment range's 1 s minimum", () => {
  expect(fitsVersion({ atMs: 5_000, endMs: 6_000 }, 100_000)).toBe(true);
  expect(fitsVersion({ atMs: 5_000, endMs: 5_999 }, 100_000)).toBe(false);
  expect(fitsVersion({ atMs: 6_000, endMs: 5_000 }, 100_000)).toBe(false);
});

test("a drag past the end of the mix is clamped to a range that fits", () => {
  const { atMs, endMs } = rangeFromDrag(105_000, 90_000, 100_000);
  expect({ atMs, endMs }).toEqual({ atMs: 90_000, endMs: 100_000 });
  expect(fitsVersion({ atMs, endMs: endMs! }, 100_000)).toBe(true);
});

test("a seek is outside the range only past its edges, give or take what a browser's seek is off by", () => {
  for (const t of [42_000, 50_000, 58_000, 42_000 - LOOP_EDGE_MS, 58_000 + LOOP_EDGE_MS]) expect(outsideRange(chorus, t)).toBe(false);
  for (const t of [0, 42_000 - LOOP_EDGE_MS - 1, 58_000 + LOOP_EDGE_MS + 1, 99_000]) expect(outsideRange(chorus, t)).toBe(true);
});

test("playback wraps once it reaches the end of the range, not before", () => {
  expect(atLoopEnd(chorus, 42_000, 100_000)).toBe(false);
  expect(atLoopEnd(chorus, 57_999, 100_000)).toBe(false);
  expect(atLoopEnd(chorus, 58_000, 100_000)).toBe(true);
  expect(atLoopEnd(chorus, 58_016, 100_000)).toBe(true);
});

test("a range to the end of the mix wraps just before the audio ends", () => {
  const outro = { atMs: 90_000, endMs: 100_000 };
  expect(atLoopEnd(outro, 100_000 - LOOP_EDGE_MS - 1, 100_000)).toBe(false);
  expect(atLoopEnd(outro, 100_000 - LOOP_EDGE_MS, 100_000)).toBe(true);
  // The file can run a few ms short of the stored duration.
  expect(atLoopEnd(outro, 99_945, 99_990)).toBe(true);
  // Its length isn't known yet: only the range's own end counts.
  expect(atLoopEnd(outro, 99_990, NaN)).toBe(false);
  expect(atLoopEnd(outro, 100_000, NaN)).toBe(true);
});
