// Supabase Auth's Send Email hook (ADR 0035, #976): only a request Supabase signed gets in.
import { createHmac } from "node:crypto";
import { expect, test } from "@playwright/test";
import { hookSignatureOk, signInEmailFor, signInLink, type SignInEmailRequest } from "../src/lib/send-email-hook-rules";

const SECRET = `v1,whsec_${Buffer.from("test-secret").toString("base64")}`;
const NOW = 1_800_000_000_000;
const BODY = '{"user":{}}';
const sign = (time: string, body = BODY, key = "test-secret") => `v1,${createHmac("sha256", key).update(`msg_1.${time}.${body}`).digest("base64")}`;
const headers = (signature: string, time = String(NOW / 1000)) =>
  new Headers({ "webhook-id": "msg_1", "webhook-timestamp": time, "webhook-signature": signature });
const seconds = (offset: number) => String(NOW / 1000 + offset);

test("a request Supabase signed gets in, also while the secret is being changed", () => {
  expect(hookSignatureOk(SECRET, headers(sign(seconds(0))), BODY, NOW)).toBe(true);
  expect(hookSignatureOk(SECRET, headers(`${sign(seconds(0), BODY, "old")} ${sign(seconds(0))}`), BODY, NOW)).toBe(true);
});

test("the example in the Standard Webhooks spec verifies", () => {
  const h = new Headers({
    "webhook-id": "msg_p5jXN8AQM9LWM0D4loKWxJek",
    "webhook-timestamp": "1614265330",
    "webhook-signature": "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
  });
  expect(hookSignatureOk("v1,whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw", h, '{"test": 2432232314}', 1614265330_000)).toBe(true);
});

test("anything else is refused", () => {
  const good = sign(seconds(0));
  expect(hookSignatureOk(SECRET, new Headers(), BODY, NOW), "no signature").toBe(false);
  expect(hookSignatureOk(SECRET, headers(""), BODY, NOW), "an empty one").toBe(false);
  expect(hookSignatureOk(SECRET, headers(sign(seconds(0), BODY, "other")), BODY, NOW), "another secret").toBe(false);
  expect(hookSignatureOk(SECRET, headers(good), '{"user":{"id":1}}', NOW), "a changed body").toBe(false);
  expect(hookSignatureOk(SECRET, headers(good, seconds(1)), BODY, NOW), "a changed time").toBe(false);
  expect(hookSignatureOk(SECRET, headers(sign("soon"), "soon"), BODY, NOW), "a time that isn't one").toBe(false);
  expect(hookSignatureOk(SECRET, headers(sign(seconds(-301)), seconds(-301)), BODY, NOW), "over 5 minutes old").toBe(false);
  expect(hookSignatureOk(SECRET, headers(sign(seconds(-299)), seconds(-299)), BODY, NOW), "under 5 minutes old").toBe(true);
});

test("the link always opens the callback page, whatever path was asked for", () => {
  const link = "https://mixdown.audio/auth/callback?token_hash=pkce_ab%2B1&type=email";
  expect(signInLink("https://mixdown.audio/auth/callback", "pkce_ab+1")).toBe(link);
  expect(signInLink("https://mixdown.audio/elsewhere?next=/x#y", "pkce_ab+1")).toBe(link);
});

// #434, ADR 0034 point 6: a client gets a code to type; the login form's link stays a link.
test("which email a request gets: a code on a review link's page, a link on the login form, none for the rest", () => {
  const request = (type: string, path: string, user: Partial<SignInEmailRequest["user"]> = {}): SignInEmailRequest => ({
    user: { id: "u", email: "a@example.test", user_metadata: {}, ...user },
    email_data: { email_action_type: type, token: "48271093", token_hash: "hash", redirect_to: `https://mixdown.audio${path}` },
  });
  const guest = { email: "", new_email: "new@example.test" };
  const code = { kind: "code", to: "a@example.test", code: "48271093" };
  expect(signInEmailFor(request("email_change", "/s", guest)), "a guest registers").toEqual({ ...code, to: "new@example.test" });
  expect(signInEmailFor(request("email_change", "/auth/callback", guest)), "never a link, whatever the address").toEqual({ ...code, to: "new@example.test" });
  expect(signInEmailFor(request("magiclink", "/s")), "a second device").toEqual(code);
  expect(signInEmailFor(request("magiclink", "/auth/callback")), "the login form").toEqual({
    kind: "link",
    to: "a@example.test",
    url: "https://mixdown.audio/auth/callback?token_hash=hash&type=email",
  });
  expect(signInEmailFor(request("email_change", "/s", { new_email: "new@example.test" })), "an account changing its address").toBeNull();
  for (const type of ["signup", "invite", "recovery", "reauthentication"]) expect(signInEmailFor(request(type, "/s")), type).toBeNull();
});
