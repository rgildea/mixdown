// What clients get before release (#427, ADR 0025): the share dialog's two questions and their mapping.
import { expect, test } from "@playwright/test";
import {
  accessRefusal,
  answerPaid,
  checkAccess,
  downloadsQuestion,
  isClientAccess,
  setDownloads,
  setPreview,
  type AccessAnswers,
} from "../src/lib/access-rules";

const first: AccessAnswers = { paid: null, access: "listen" };

test("Get paid keeps what clients hear: full quality unless the studio chose the preview", () => {
  expect(answerPaid(first, true)).toEqual({ paid: true, access: "listen" });
  expect(answerPaid(first, false)).toEqual({ paid: false, access: "listen" });
  for (const paid of [true, false]) {
    expect(answerPaid({ paid: null, access: "preview" }, paid)).toEqual({ paid, access: "preview" });
    expect(answerPaid({ paid: !paid, access: "preview" }, paid)).toEqual({ paid, access: "preview" });
  }
});

test("Get paid Yes turns downloads off; No leaves them as they are", () => {
  expect(answerPaid({ paid: false, access: "open" }, true)).toEqual({ paid: true, access: "listen" });
  expect(answerPaid({ paid: null, access: "open" }, false)).toEqual({ paid: false, access: "open" });
});

test("switching to or from the preview turns downloads off; picking the same again changes nothing", () => {
  expect(setPreview({ paid: true, access: "preview" }, false)).toEqual({ paid: true, access: "listen" });
  expect(setPreview({ paid: false, access: "open" }, true)).toEqual({ paid: false, access: "preview" });
  expect(setPreview({ paid: false, access: "preview" }, false)).toEqual({ paid: false, access: "listen" });
  expect(setPreview({ paid: false, access: "open" }, false)).toEqual({ paid: false, access: "open" });
});

test("downloads turn on only on full quality without Get paid", () => {
  expect(setDownloads({ paid: false, access: "listen" }, true)).toEqual({ paid: false, access: "open" });
  expect(setDownloads({ paid: false, access: "open" }, false)).toEqual({ paid: false, access: "listen" });
  expect(setDownloads({ paid: true, access: "listen" }, true)).toEqual({ paid: true, access: "listen" });
  expect(setDownloads({ paid: false, access: "preview" }, true)).toEqual({ paid: false, access: "preview" });
  expect(setDownloads(first, true)).toEqual({ paid: null, access: "open" });
});

test("the downloads question: hidden on the preview, disabled with Get paid or an unpaid delivery", () => {
  expect(downloadsQuestion({ paid: true, access: "preview" }, false)).toEqual({ shown: false });
  expect(downloadsQuestion({ paid: false, access: "preview" }, true)).toEqual({ shown: false });
  expect(downloadsQuestion({ paid: true, access: "listen" }, false)).toEqual({
    shown: true,
    on: false,
    disabled: true,
    hint: "Turn off “Get paid” to allow downloads.",
  });
  expect(downloadsQuestion({ paid: false, access: "listen" }, true)).toMatchObject({
    shown: true,
    disabled: true,
    hint: "Not while the released files wait for payment. Mark the delivery paid, or withdraw it, first.",
  });
  expect(downloadsQuestion({ paid: false, access: "open" }, false)).toMatchObject({ shown: true, on: true, disabled: false });
  expect(downloadsQuestion({ paid: false, access: "listen" }, false)).toMatchObject({ shown: true, on: false, disabled: false });
});

test("checkAccess takes only what the dialog sends", () => {
  expect(checkAccess(false, "open")).toEqual({ ok: true, paid: false, access: "open" });
  expect(checkAccess(true, "preview")).toEqual({ ok: true, paid: true, access: "preview" });
  expect(checkAccess(true, "listen")).toEqual({ ok: true, paid: true, access: "listen" });
  expect(checkAccess(true, "open")).toMatchObject({ ok: false });
  for (const [paid, access] of [
    [null, "listen"],
    ["true", "listen"],
    [false, "everything"],
    [false, undefined],
  ]) {
    expect(checkAccess(paid, access), JSON.stringify([paid, access])).toEqual({ ok: false, error: "Invalid request." });
  }
  expect(isClientAccess("listen")).toBe(true);
  expect(isClientAccess("LISTEN")).toBe(false);
});

test("refusals are worded for the studio", () => {
  expect(accessRefusal("MX424")).toMatch(/preview is still being made/);
  expect(accessRefusal("MX402")).toMatch(/wait for payment/);
  expect(accessRefusal("23514")).toMatch(/Get paid/);
  expect(accessRefusal("42501")).toBe("Project not found.");
  expect(accessRefusal(undefined)).toBe("Couldn't save. Try again.");
});
