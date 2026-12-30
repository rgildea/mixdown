// What the login form says when Supabase refuses (#23, #976).
import { expect, test } from "@playwright/test";
import { loginError } from "../src/lib/login-error-rules";

test("the form says what went wrong, but never that an address has no account", () => {
  expect(loginError({ status: 400, code: "captcha_failed" })).toContain("We couldn't check your browser. Turn off any ad or content blocker");
  expect(loginError({ status: 429, code: "over_request_rate_limit" })).toBe("Too many attempts. Wait a minute and try again.");
  expect(loginError({ status: 429 })).toContain("Too many sign-in emails.");
  for (const failed of [{ status: 500 }, { status: 422, code: "hook_timeout" }, {}]) {
    expect(loginError(failed)).toBe("We couldn't send the email. Try again in a minute.");
  }
  expect(loginError({ status: 422, code: "otp_disabled" })).toBeNull();
});
