// Automatic retry of a failed upload PUT (#21): which failures retry, and the waits.
import { expect, test } from "@playwright/test";
import { putFailure, RETRY_DELAYS_MS, retryDelay } from "../src/lib/upload-retry-rules";

test("a network error or a 5xx retries", () => {
  expect(putFailure(0, false)).toBe("retry");
  expect(putFailure(500, false)).toBe("retry");
  expect(putFailure(502, true)).toBe("retry");
  expect(putFailure(503, false)).toBe("retry");
});

test("a 412 on a re-signed PUT means the object is already stored", () => {
  expect(putFailure(412, true)).toBe("stored");
});

test("a 412 without If-None-Match, and every other 4xx, is refused", () => {
  expect(putFailure(412, false)).toBe("refused");
  for (const status of [400, 403, 404, 408, 411, 429]) expect(putFailure(status, true)).toBe("refused");
});

test("two retries, 1 s then 3 s; none before the first or after the second", () => {
  expect(RETRY_DELAYS_MS).toEqual([1_000, 3_000]);
  expect(retryDelay(1)).toBe(1_000);
  expect(retryDelay(2)).toBe(3_000);
  expect(retryDelay(0)).toBeNull();
  expect(retryDelay(3)).toBeNull();
  expect(retryDelay(1.5)).toBeNull();
  expect(retryDelay(-1)).toBeNull();
});
