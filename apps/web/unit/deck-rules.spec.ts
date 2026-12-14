// The player's deck of audio elements (#159): where a switch lands, which elements are kept, when a URL is re-signed,
// and the crossfade's level.
import { expect, test } from "@playwright/test";
import {
  atTrackEnd,
  canRetry,
  clampTime,
  escapeHtml,
  fadeLevel,
  inSync,
  IN_SYNC_S,
  isStale,
  KEEP,
  pushRecent,
  RETRY_GAP_MS,
  STALE_MS,
  versionsToKeep,
} from "../src/lib/deck-rules";

test("clampTime keeps the time, but not before 0 or past a shorter version's end", () => {
  expect(clampTime(30, 45)).toBe(30);
  expect(clampTime(43, 40)).toBe(40);
  expect(clampTime(40, 40)).toBe(40);
  expect(clampTime(-1, 40)).toBe(0);
  expect(clampTime(0, 0)).toBe(0);
});

test("clampTime with an unknown length (NaN, Infinity for a stream) keeps the time; a bad time is 0", () => {
  expect(clampTime(30, NaN)).toBe(30);
  expect(clampTime(30, Infinity)).toBe(30);
  expect(clampTime(30, -1)).toBe(30);
  expect(clampTime(NaN, 40)).toBe(0);
  expect(clampTime(Infinity, 40)).toBe(0);
});

test("a URL is stale only after 50 minutes, so it's re-signed before the 1-hour expiry (#72)", () => {
  const signedAt = 1_000_000;
  expect(STALE_MS).toBe(50 * 60 * 1000);
  expect(isStale(signedAt, signedAt)).toBe(false);
  expect(isStale(signedAt, signedAt + STALE_MS)).toBe(false);
  expect(isStale(signedAt, signedAt + STALE_MS + 1)).toBe(true);
});

test("a load error gets a fresh URL, unless the last refresh was under 30 s ago (no retry loop, #72)", () => {
  expect(canRetry(-Infinity, 0)).toBe(true); // never refreshed
  expect(canRetry(1_000, 1_000 + RETRY_GAP_MS - 1)).toBe(false);
  expect(canRetry(1_000, 1_000 + RETRY_GAP_MS)).toBe(true);
});

test("pushRecent puts the version heard first, once", () => {
  expect(pushRecent([], "a")).toEqual(["a"]);
  expect(pushRecent(["a"], "b")).toEqual(["b", "a"]);
  expect(pushRecent(["b", "a"], "a")).toEqual(["a", "b"]);
  expect(pushRecent(["a", "b"], "a")).toEqual(["a", "b"]);
  const recent = ["a"];
  pushRecent(recent, "b");
  expect(recent).toEqual(["a"]); // not changed in place
});

test("versionsToKeep: the playing one and the last one heard, plus the target and anything loading", () => {
  expect(KEEP).toBe(2);
  expect([...versionsToKeep(["c", "b", "a"], "c")].sort()).toEqual(["b", "c"]);
  expect([...versionsToKeep(["b", "a"], "c")].sort()).toEqual(["a", "b", "c"]); // switching to c: not yet heard
  expect([...versionsToKeep(["c", "b", "a"], "c", ["d"])].sort()).toEqual(["b", "c", "d"]);
  expect([...versionsToKeep(["a"], "a")]).toEqual(["a"]);
  expect([...versionsToKeep(["c", "b", "a"], "c", [], 1)]).toEqual(["c"]);
});

test("inSync: within 150 ms counts as the same moment", () => {
  expect(IN_SYNC_S).toBe(0.15);
  expect(inSync(30, 30)).toBe(true);
  expect(inSync(30, 30.15)).toBe(true);
  expect(inSync(30.15, 30)).toBe(true);
  expect(inSync(30, 30.2)).toBe(false);
  expect(inSync(30, 30.005, 0.01)).toBe(true);
  expect(inSync(30, 30.02, 0.01)).toBe(false);
});

test("fadeLevel is a straight line from one level to the other, held at the ends", () => {
  expect(fadeLevel(1, 0, -1, 0.02)).toBe(1);
  expect(fadeLevel(1, 0, 0, 0.02)).toBe(1);
  expect(fadeLevel(1, 0, 0.01, 0.02)).toBeCloseTo(0.5, 10);
  expect(fadeLevel(0, 1, 0.005, 0.02)).toBeCloseTo(0.25, 10);
  expect(fadeLevel(1, 0, 0.02, 0.02)).toBe(0);
  expect(fadeLevel(1, 0, 5, 0.02)).toBe(0);
  expect(fadeLevel(0.3, 1, 0, 0)).toBe(1); // no duration: straight to the end
});

test("escapeHtml makes a URL or a mix name safe inside the server-rendered audio element", () => {
  expect(escapeHtml("https://x.test/a?b=1&c=2")).toBe("https://x.test/a?b=1&amp;c=2");
  expect(escapeHtml(`Play v1, "Mix" <b>&'x'`)).toBe("Play v1, &quot;Mix&quot; &lt;b&gt;&amp;&#39;x&#39;");
  expect(escapeHtml(`"><script>alert(1)</script>`)).not.toMatch(/[<>"]/);
  expect(escapeHtml("plain")).toBe("plain");
});

test("at the end of a track an album plays on, stops for a comment being written, and a single or last track stops (#432)", () => {
  expect(atTrackEnd(true, false)).toBe("play-on");
  expect(atTrackEnd(true, true)).toBe("hold");
  expect(atTrackEnd(false, false)).toBe("stop");
  expect(atTrackEnd(false, true)).toBe("stop");
});
