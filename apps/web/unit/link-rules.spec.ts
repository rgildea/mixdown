// The review link's message to the client (#230), shared by the share card and saveClientMessage.
import { expect, test } from "@playwright/test";
import {
  checkClientMessage,
  checkClosingDate,
  checkLinkPassword,
  CLIENT_MESSAGE_MAX,
  CLOSING_DATE_PAST,
  closingMoment,
  dayValue,
  isClosed,
  lastOpenMoment,
  minutesUntil,
} from "../src/lib/link-rules";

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

// The closing date (#608). The day the studio picks closes at the end of that day in their own time zone.
test("a picked day closes at the next local midnight", () => {
  expect(closingMoment("2026-12-20")).toBe(new Date(2026, 11, 21).toISOString());
  // Month and year ends roll over.
  expect(closingMoment("2026-12-31")).toBe(new Date(2027, 0, 1).toISOString());
  expect(closingMoment("2028-02-29")).toBe(new Date(2028, 2, 1).toISOString());
});

test("anything but a real calendar day has no closing moment", () => {
  for (const bad of ["", "2026-02-30", "2026-13-01", "2026-12-1", "20-12-2026", "2026-12-20T00:00", "2027-02-29"]) {
    expect(closingMoment(bad), bad).toBeNull();
  }
});

test("the last open day is the picked day, and the date field shows it again", () => {
  const closes = closingMoment("2026-12-20")!;
  expect(dayValue(new Date(lastOpenMoment(closes)))).toBe("2026-12-20");
  expect(dayValue(new Date(2026, 0, 5))).toBe("2026-01-05");
});

test("a link is closed from its closing moment on, never without one", () => {
  const closes = "2026-12-21T05:00:00.000Z";
  expect(isClosed(null, new Date("2030-01-01T00:00:00Z"))).toBe(false);
  expect(isClosed(closes, new Date("2026-12-21T04:59:59.999Z"))).toBe(false);
  expect(isClosed(closes, new Date(closes))).toBe(true);
  expect(isClosed(closes, new Date("2026-12-22T00:00:00Z"))).toBe(true);
});

test("the Server Action saves a future moment, clears on null, and refuses the rest", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  expect(checkClosingDate(null, now)).toEqual({ ok: true, value: null });
  expect(checkClosingDate("2026-12-21T05:00:00Z", now)).toEqual({ ok: true, value: "2026-12-21T05:00:00.000Z" });
  expect(checkClosingDate("2026-12-10T12:00:00Z", now)).toEqual({ ok: false, error: CLOSING_DATE_PAST });
  expect(checkClosingDate("2026-12-01T00:00:00Z", now)).toEqual({ ok: false, error: CLOSING_DATE_PAST });
  for (const bad of [undefined, 5, "", "soon", {}, "x".repeat(41)]) {
    expect(checkClosingDate(bad, now)).toEqual({ ok: false, error: "Invalid date." });
  }
});

// The link's password (#428, ADR 0028 point 9): the same rules set_link_password checks.
test("checkLinkPassword: empty clears it; 6 to 64 characters, kept exactly as typed", () => {
  expect(checkLinkPassword("")).toEqual({ ok: true, value: null });
  expect(checkLinkPassword("abcdef")).toEqual({ ok: true, value: "abcdef" });
  expect(checkLinkPassword("Paper Lanterns")).toEqual({ ok: true, value: "Paper Lanterns" });
  expect(checkLinkPassword("x".repeat(64))).toEqual({ ok: true, value: "x".repeat(64) });
  expect(checkLinkPassword("abcde").ok).toBe(false);
  expect(checkLinkPassword("x".repeat(65)).ok).toBe(false);
});

test("checkLinkPassword counts characters, not UTF-16 units, and refuses over 72 bytes (bcrypt reads no further)", () => {
  expect(checkLinkPassword("🎛🎛🎛🎛🎛🎛")).toEqual({ ok: true, value: "🎛🎛🎛🎛🎛🎛" }); // 6 characters, 24 bytes
  expect(checkLinkPassword("🎛".repeat(18))).toEqual({ ok: true, value: "🎛".repeat(18) }); // 72 bytes
  expect(checkLinkPassword("🎛".repeat(19)).ok).toBe(false); // 76 bytes, 19 characters
});

test("checkLinkPassword refuses whitespace at either end rather than trimming it", () => {
  expect(checkLinkPassword(" abcdef").ok).toBe(false);
  expect(checkLinkPassword("abcdef ").ok).toBe(false);
  expect(checkLinkPassword("abcdef\n").ok).toBe(false);
  expect(checkLinkPassword("abc def").ok).toBe(true);
});

test("checkLinkPassword refuses anything but a string", () => {
  expect(checkLinkPassword(null).ok).toBe(false);
  expect(checkLinkPassword(123456).ok).toBe(false);
  expect(checkLinkPassword(["abcdef"]).ok).toBe(false);
});

test("minutesUntil: whole minutes up, at least 1; 15 for an unreadable time", () => {
  const now = new Date("2026-12-11T10:00:00Z");
  expect(minutesUntil("2026-12-11T10:12:00Z", now)).toBe(12);
  expect(minutesUntil("2026-12-11T10:11:01Z", now)).toBe(12);
  expect(minutesUntil("2026-12-11T10:00:10Z", now)).toBe(1);
  expect(minutesUntil("2026-12-11T09:59:00Z", now)).toBe(1);
  expect(minutesUntil("", now)).toBe(15);
});
