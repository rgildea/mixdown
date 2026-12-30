// Notification email content (ADR 0014, #116).
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  cutBody,
  emailOrder,
  emailSubject,
  escapeHtml,
  joinNames,
  mayStartSend,
  MAX_EMAIL_BODY,
  renderClientCommentEmail,
  renderCodeEmail,
  renderSignInEmail,
  SEND_DEADLINE_MS,
  type EmailComment,
} from "../src/lib/email-templates";

const c = (over: Partial<EmailComment> = {}): EmailComment => ({
  version_number: 4,
  at_ms: 42_000,
  body: "Can the backing vocals come up here?",
  author_name: "J.M.",
  created_at: "2026-11-23T10:00:00Z",
  ...over,
});
const URL = "https://mixdown.example/projects/7a000000-0000-4000-8000-000000000000?track=8c1e0000-0000-4000-8000-000000000000";

test("escapeHtml escapes every character that matters in text and attributes", () => {
  expect(escapeHtml(`<script>alert("x")</script> & 'y'`)).toBe("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;y&#39;");
  expect(escapeHtml("&amp;")).toBe("&amp;amp;"); // escaped once more, never left as an entity
});

test("cutBody keeps up to 500 characters and cuts with …", () => {
  expect(cutBody("  short  ")).toBe("short");
  expect(cutBody("a".repeat(MAX_EMAIL_BODY))).toBe("a".repeat(MAX_EMAIL_BODY));
  const cut = cutBody("a".repeat(MAX_EMAIL_BODY + 1));
  expect(Array.from(cut)).toHaveLength(MAX_EMAIL_BODY);
  expect(cut.endsWith("…")).toBe(true);
  // Never splits an emoji (a surrogate pair).
  const emoji = cutBody("🎸".repeat(MAX_EMAIL_BODY + 10));
  expect(Array.from(emoji)).toHaveLength(MAX_EMAIL_BODY);
  expect(emoji).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
});

test("joinNames: distinct names, 'and' before the last", () => {
  expect(joinNames([])).toBe("");
  expect(joinNames(["J.M."])).toBe("J.M.");
  expect(joinNames(["J.M.", "J.M."])).toBe("J.M.");
  expect(joinNames(["K.L.", "J.M.", "K.L."])).toBe("K.L. and J.M.");
  expect(joinNames(["A", "B", "C"])).toBe("A, B and C");
});

test("emailOrder: whole-mix first, then by version and timecode, then oldest", () => {
  const list = [
    c({ body: "v4 2:51", at_ms: 171_000 }),
    c({ body: "v4 whole", at_ms: null }),
    c({ body: "v3 1:05", version_number: 3, at_ms: 65_000 }),
    c({ body: "v4 0:42 later", created_at: "2026-11-23T10:05:00Z" }),
    c({ body: "v4 0:42" }),
    c({ body: "v3 whole", version_number: 3, at_ms: null }),
  ];
  expect(list.toSorted(emailOrder).map((x) => x.body)).toEqual(["v3 whole", "v4 whole", "v3 1:05", "v4 0:42", "v4 0:42 later", "v4 2:51"]);
});

test("emailSubject: one comment names the author and time; several give the count and names", () => {
  expect(emailSubject("Slow dissolve", [c()])).toBe("Slow dissolve: J.M. commented at 0:42");
  expect(emailSubject("Slow dissolve", [c({ at_ms: null })])).toBe("Slow dissolve: J.M. commented on the whole mix");
  expect(emailSubject("Slow dissolve", [c(), c(), c()])).toBe("Slow dissolve: 3 new comments from J.M.");
  expect(emailSubject("Slow dissolve", [c({ author_name: "K.L." }), c()])).toBe("Slow dissolve: 2 new comments from K.L. and J.M.");
});

test("a range comment shows 0:42–0:58 in the subject, the text part and the HTML chip (#139)", () => {
  const range = c({ end_ms: 58_000 });
  expect(emailSubject("Slow dissolve", [range])).toBe("Slow dissolve: J.M. commented at 0:42–0:58");
  const mail = renderClientCommentEmail({ track_title: "Slow dissolve", studio: "R.G. Studio", comments: [range, c({ end_ms: null })] }, URL);
  expect(mail.text).toContain("v4 · 0:42–0:58 · J.M.");
  expect(mail.text).toContain("v4 · 0:42 · J.M.");
  expect(mail.html).toContain(">0:42–0:58</span>");
});

test("the email escapes client-written text everywhere and links only to the track page", () => {
  const evil = `<img src=x onerror=alert(1)> "quoted" & more`;
  const mail = renderClientCommentEmail(
    { track_title: `<b>Song</b>`, studio: `<i>Studio</i>`, comments: [c({ body: evil, author_name: `<script>x</script>` })] },
    URL,
  );
  expect(mail.html).not.toContain("<img");
  expect(mail.html).not.toContain("<script>x");
  expect(mail.html).not.toContain("<b>Song");
  expect(mail.html).not.toContain("<i>Studio");
  expect(mail.html).toContain("&lt;img src=x onerror=alert(1)&gt; &quot;quoted&quot; &amp; more");
  const hrefs = [...mail.html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
  expect(hrefs).toEqual([URL]);
  // The plain-text part is plain: the text as written.
  expect(mail.text).toContain(evil);
});

test("the email has every comment (cut to 500), the track link and the footer, in both parts", () => {
  const long = "x".repeat(600);
  const mail = renderClientCommentEmail(
    { track_title: "Slow dissolve", studio: "R.G. Studio", comments: [c(), c({ at_ms: null, body: long, created_at: "2026-11-23T09:00:00Z" })] },
    URL,
  );
  expect(mail.subject).toBe("Slow dissolve: 2 new comments from J.M.");
  expect(mail.text.split("\n").slice(0, 3)).toEqual(["Slow dissolve: 2 new comments from J.M.", "", "v4 · Whole mix · J.M."]);
  expect(mail.text).toContain("v4 · 0:42 · J.M.");
  expect(mail.text).toContain(`${"x".repeat(499)}…`);
  expect(mail.text).not.toContain("x".repeat(500));
  expect(mail.text).toContain(`Open Slow dissolve (sign-in needed):\n${URL}`);
  expect(mail.text).toContain("You're getting this because you're a member of R.G. Studio on Mixdown.");
  expect(mail.html).toContain("2 new comments on Slow dissolve");
  expect(mail.html).toContain("From J.M.");
  expect(mail.html).toContain(">0:42<");
  expect(mail.html).toContain("Open Slow dissolve");
  expect(mail.html).toContain("prefers-color-scheme: dark");
});

test("a single comment's email says who commented, without a From line", () => {
  const mail = renderClientCommentEmail({ track_title: "Slow dissolve", studio: "S", comments: [c()] }, URL);
  expect(mail.html).toContain("J.M. commented on Slow dissolve");
  expect(mail.html).not.toContain("From J.M.");
});

test("mayStartSend: no send starts 4 minutes or more after the claim", () => {
  expect(mayStartSend(0, 0)).toBe(true);
  expect(mayStartSend(0, SEND_DEADLINE_MS - 1)).toBe(true);
  expect(mayStartSend(0, SEND_DEADLINE_MS)).toBe(false);
  expect(mayStartSend(0, SEND_DEADLINE_MS + 60_000)).toBe(false);
  expect(SEND_DEADLINE_MS).toBe(240_000);
});

test("the comment email declares English for screen readers (#692)", () => {
  expect(renderClientCommentEmail({ track_title: "Slow dissolve", studio: "S", comments: [c()] }, URL).html).toMatch(/^<!doctype html><html lang="en">/);
});

test("the Supabase sign-in and invite emails are whole documents that declare English (#692)", () => {
  for (const name of ["magic_link.html", "invite.html", "email_change.html"]) {
    const html = readFileSync(path.join(__dirname, "..", "..", "..", "supabase", "templates", name), "utf8");
    expect(html, name).toMatch(/^<!doctype html>\n<html lang="en">/);
    expect(html.trimEnd(), name).toMatch(/<\/html>$/);
  }
});

// #266: a client's reply says what it answers, and sorts at its parent's time.
test("a reply sorts at its parent's time and says what it answers", () => {
  const reply = c({ body: "Thanks!", at_ms: null, reply_to: { author_name: "R.G.", at_ms: 83_000, end_ms: null }, created_at: "2026-11-23T10:10:00Z" });
  const list = [c({ body: "v4 2:51", at_ms: 171_000 }), reply, c({ body: "v4 0:42" })];
  expect(list.toSorted(emailOrder).map((x) => x.body)).toEqual(["v4 0:42", "Thanks!", "v4 2:51"]);
  expect(emailSubject("Slow dissolve", [reply])).toBe("Slow dissolve: J.M. replied to R.G. at 1:23");
  const mail = renderClientCommentEmail({ track_title: "Slow dissolve", studio: "S", comments: [reply] }, URL);
  expect(mail.text).toContain("v4 · Reply to R.G. at 1:23 · J.M.");
  expect(mail.html).toContain("Reply to R.G.");
  expect(mail.html).toContain(">1:23<");
});

// The words of an email, line by line.
const words = (html: string) =>
  html
    .replace(/<style>[\s\S]*?<\/style>|<!--[\s\S]*?-->|<div style="display:none.*?<\/div>/g, "")
    .replace(/<b [^>]*>|<\/b>/g, "")
    .replace(/<[^>]+>/g, "\n")
    .replaceAll("&#39;", "'").replaceAll("&nbsp;", " ")
    .split("\n").map((line) => line.trim()).filter(Boolean);

// #976: our app sends the sign-in email; previews still send Supabase's template. The words must stay the same.
test("the sign-in email and the invite read the same as Supabase's template", () => {
  const source = readFileSync(path.join(__dirname, "..", "..", "..", "supabase", "templates", "magic_link.html"), "utf8");
  const url = "https://mixdown.audio/auth/callback?token_hash=abc&type=email";
  for (const invite of [false, true]) {
    const template = source
      .replace(/{{ if \.Data\.invite }}(.*?)(?:{{ else }}(.*?))?{{ end }}/g, (_, yes: string, no = "") => (invite ? yes : no))
      .replaceAll("{{ .Email }}", "a@example.test").replaceAll("{{ .RedirectTo }}", "https://mixdown.audio/auth/callback").replaceAll("{{ .TokenHash }}", "abc");
    const mail = renderSignInEmail({ email: "a@example.test", invite }, url);
    expect(words(mail.html)).toEqual(words(template));
    expect(mail.html).toContain(`href="${escapeHtml(url)}"`);
    expect(template).toContain(`href="${escapeHtml(url)}"`);
    expect(mail.text).toContain(url);
    expect(mail.subject).toBe(invite ? "Ryan invited you to the Mixdown beta" : "Your Mixdown sign-in link");
  }
});

// #434, ADR 0034 point 6: a link in this email would let someone register another person's address with one tap.
test("the client's code email holds the code and no link, and reads the same as Supabase's template", () => {
  const source = readFileSync(path.join(__dirname, "..", "..", "..", "supabase", "templates", "email_change.html"), "utf8");
  const mail = renderCodeEmail("48271093");
  expect(words(mail.html)).toEqual(words(source.replaceAll("{{ .Token }}", "48271093")));
  expect(mail.subject).toBe("Your Mixdown code");
  expect(mail.text).toContain("48271093");
  for (const part of [mail.html, mail.text, source]) expect(part).not.toMatch(/href|https?:|TokenHash|ConfirmationURL/i);
});
