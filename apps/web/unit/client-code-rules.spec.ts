// The code a client types to register or sign in (#434).
import { expect, test } from "@playwright/test";
import { CODE_LASTS_MS, parseCode, readPendingCode, sendCodeError, typeCodeError } from "../src/lib/client-code-rules";

test("a code is 8 digits, however it was pasted", () => {
  for (const typed of ["48271093", " 48271093\n", "4827 1093", "4827-1093"]) expect(parseCode(typed), typed).toBe("48271093");
  for (const typed of ["", "4827109", "482710934", "4827109a", "٤٨٢٧١٠٩٣"]) expect(parseCode(typed), typed).toBeNull();
});

test("a waiting code is read back until it stops working", () => {
  const pending = { email: "a@example.test", type: "email_change", sentAt: 1_000 } as const;
  const raw = JSON.stringify(pending);
  expect(readPendingCode(raw, 1_000 + CODE_LASTS_MS - 1)).toEqual(pending);
  expect(readPendingCode(raw, 1_000 + CODE_LASTS_MS)).toBeNull();
  const offer = { ...pending, offer: { projectId: "p1", updates: true } };
  expect(readPendingCode(JSON.stringify(offer), 1_000)).toEqual(offer);
  for (const bad of [null, "", "{", "null", JSON.stringify({ ...pending, type: "sms" }), JSON.stringify({ ...pending, email: 1 })])
    expect(readPendingCode(bad, 1_000), String(bad)).toBeNull();
});

test("a refused request or code says what to do", () => {
  expect(sendCodeError({ status: 429, code: "over_email_send_rate_limit" })).toBe("Too many attempts. Wait a minute and try again.");
  expect(sendCodeError({ status: 429 })).toBe("Too many codes were sent. Use the last one, or try again later.");
  expect(sendCodeError({ status: 400, code: "captcha_failed" })).toContain("We couldn't check your browser.");
  expect(sendCodeError({ status: 400, code: "validation_failed" })).toBe("Enter a valid email address.");
  expect(sendCodeError({ status: 500 })).toBe("We couldn't send the email. Try again in a minute.");
  expect(typeCodeError({ status: 403, code: "otp_expired" })).toBe("That code doesn't work. Check it, or send a new one.");
  expect(typeCodeError({ status: 429, code: "over_request_rate_limit" })).toBe("Too many attempts. Wait a minute and try again.");
  for (const status of [undefined, 0, 502, 503, 504]) expect(typeCodeError({ status })).toBe("Couldn't reach the server. Try again.");
  expect(typeCodeError({ status: 422, code: "email_exists" })).toBe("That code didn't work. Send a new one.");
  expect(typeCodeError({ status: 500, code: "unexpected_failure" })).toBe("That didn't work. Try again, or send a new code.");
});
