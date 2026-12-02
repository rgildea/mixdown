// The client's new-version email address (#262): the browser and route check it before the database does.
import { expect, test } from "@playwright/test";
import { checkVersionEmail, senderName, VERSION_EMAIL_INVALID } from "../src/lib/version-email-rules";

test("an empty or null address turns emails off", () => {
  expect(checkVersionEmail(null)).toEqual({ ok: true, value: null });
  expect(checkVersionEmail("")).toEqual({ ok: true, value: null });
  expect(checkVersionEmail("   ")).toEqual({ ok: true, value: null });
});

test("an address is trimmed", () => {
  expect(checkVersionEmail("  jm@example.com ")).toEqual({ ok: true, value: "jm@example.com" });
});

test("a bad shape, a non-string or an over-long address is refused", () => {
  for (const bad of ["jm", "jm@example", "@example.com", "jm@@example.com", "j m@example.com", "jm@exa mple.com", "a,b@example.com", "a;b@example.com", "<a@example.com>", '"a"@example.com', "a(b)@example.com", 42, {}]) {
    expect(checkVersionEmail(bad)).toEqual({ ok: false, error: VERSION_EMAIL_INVALID });
  }
  const local = "a".repeat(254 - "@example.com".length);
  expect(checkVersionEmail(`${local}@example.com`).ok).toBe(true);
  expect(checkVersionEmail(`a${local}@example.com`)).toEqual({ ok: false, error: VERSION_EMAIL_INVALID });
});

test("the sender is the studio's name, or your engineer", () => {
  expect(senderName("Northside Studio")).toBe("Northside Studio");
  expect(senderName(null)).toBe("your engineer");
});
