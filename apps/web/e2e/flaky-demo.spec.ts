import { expect, test } from "@playwright/test";

// Throwaway (#1004), never merged, second run: fails on the first try wherever there is a retry. The repeat job has none, so it passes there.
const failOnce = (info: { retry: number; project: { retries: number } }) =>
  expect(info.project.retries > 0 && info.retry === 0).toBe(false);

test("fails once `@rgildea` #1004 <b>bold</b> @webkit", ({}, info) => failOnce(info));
