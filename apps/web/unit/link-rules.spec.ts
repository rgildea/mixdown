// The review link's message to the client (#230), shared by the share card and saveClientMessage.
import { expect, test } from "@playwright/test";
import { checkClientMessage, CLIENT_MESSAGE_MAX } from "../src/lib/link-rules";

test("a message is trimmed at both ends and keeps its line breaks", () => {
  expect(checkClientMessage("  J., one review for the band.\n\nHeadphones first.  \n")).toEqual({
    ok: true,
    value: "J., one review for the band.\n\nHeadphones first.",
  });
});

test("Windows line endings count as one character each", () => {
  expect(checkClientMessage("a\r\nb\rc")).toEqual({ ok: true, value: "a\nb\nc" });
  const atLimit = `${"x".repeat(CLIENT_MESSAGE_MAX - 2)}\r\ny`;
  expect(checkClientMessage(atLimit)).toEqual({ ok: true, value: `${"x".repeat(CLIENT_MESSAGE_MAX - 2)}\ny` });
});

test("an empty or blank message removes it (null)", () => {
  for (const blank of ["", "   ", "\n\t\n", " ﻿"]) {
    expect(checkClientMessage(blank), JSON.stringify(blank)).toEqual({ ok: true, value: null });
  }
});

test("500 characters is fine; 501 is refused, counted after trimming", () => {
  expect(checkClientMessage("x".repeat(CLIENT_MESSAGE_MAX))).toEqual({ ok: true, value: "x".repeat(CLIENT_MESSAGE_MAX) });
  expect(checkClientMessage(`  ${"x".repeat(CLIENT_MESSAGE_MAX)}  `)).toEqual({ ok: true, value: "x".repeat(CLIENT_MESSAGE_MAX) });
  expect(checkClientMessage("x".repeat(CLIENT_MESSAGE_MAX + 1))).toEqual({
    ok: false,
    error: "Keep the message to 500 characters or fewer.",
  });
});

test("anything but a string is refused", () => {
  for (const bad of [null, undefined, 42, ["hi"], { message: "hi" }]) {
    expect(checkClientMessage(bad), JSON.stringify(bad)).toEqual({ ok: false, error: "Invalid message." });
  }
});
