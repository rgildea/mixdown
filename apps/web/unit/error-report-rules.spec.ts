import { expect, test } from "@playwright/test";
import { readdirSync } from "node:fs";
import path from "node:path";
import { scrubDeep, scrubPath, scrubText, scrubUrl, TOKEN_ROUTES, TRUNCATED } from "@/lib/error-report-rules";

// What an error report may carry (ADR 0031, #735): no query strings, no fragments, no token path segments.

const APP = path.join(__dirname, "..", "src", "app");

/** Every route prefix whose next folder is `[token]`, from the folders under src/app (route groups left out). */
function tokenFolders(dir = APP, route = "/"): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .flatMap((e) => {
      if (e.name === "[token]") return [route];
      const next = /^\(.*\)$/.test(e.name) ? route : `${route}${e.name}/`;
      return tokenFolders(path.join(dir, e.name), next);
    });
}

test("every [token] folder under src/app is a token route", () => {
  const folders = tokenFolders();
  expect(folders.length).toBeGreaterThan(0);
  for (const route of folders) expect(TOKEN_ROUTES, `${route}[token] is missing from TOKEN_ROUTES`).toContain(route);
});

test("scrubPath replaces the segment after each token route", () => {
  expect(scrubPath("/s/abc123")).toBe("/s/[token]");
  expect(scrubPath("/s/abc123/more")).toBe("/s/[token]/more");
  expect(scrubPath("/unsubscribe/tok")).toBe("/unsubscribe/[token]");
  expect(scrubPath("/api/unsubscribe/tok")).toBe("/api/unsubscribe/[token]");
});

test("scrubPath leaves other paths alone", () => {
  expect(scrubPath("/projects/1b2c")).toBe("/projects/1b2c");
  expect(scrubPath("/review/1b2c")).toBe("/review/1b2c");
  expect(scrubPath("/songs/s/x")).toBe("/songs/s/x");
  expect(scrubPath("/s/")).toBe("/s/");
  expect(scrubPath("/s")).toBe("/s");
  expect(scrubPath("/s/[token]")).toBe("/s/[token]");
  expect(scrubPath("")).toBe("");
});

test("scrubUrl drops the query and fragment of an absolute URL and scrubs its path", () => {
  expect(scrubUrl("https://mixdown.audio/s/abc?x=1#y")).toBe("https://mixdown.audio/s/[token]");
  expect(scrubUrl("https://acct.r2.cloudflarestorage.com/bucket/key.flac?X-Amz-Signature=sig")).toBe(
    "https://acct.r2.cloudflarestorage.com/bucket/key.flac",
  );
  expect(scrubUrl("https://mixdown.audio/auth/callback#access_token=secret")).toBe("https://mixdown.audio/auth/callback");
  expect(scrubUrl("http://localhost:3000/projects")).toBe("http://localhost:3000/projects");
});

test("scrubUrl keeps a relative URL relative", () => {
  expect(scrubUrl("/s/abc?x=1")).toBe("/s/[token]");
  expect(scrubUrl("/api/unsubscribe/tok#f")).toBe("/api/unsubscribe/[token]");
  expect(scrubUrl("/projects?tab=files")).toBe("/projects");
});

test("scrubUrl treats what isn't a URL as text", () => {
  expect(scrubUrl("not a url")).toBe("not a url");
  expect(scrubUrl("http://[bad")).toBe("http://[bad");
});

test("scrubText scrubs every URL and path inside free text", () => {
  expect(scrubText("GET /s/abc123")).toBe("GET /s/[token]");
  expect(scrubText("POST /s/[token]")).toBe("POST /s/[token]");
  expect(scrubText("failed: https://x.r2.dev/a.flac?sig=1 and https://mixdown.audio/unsubscribe/t2")).toBe(
    "failed: https://x.r2.dev/a.flac and https://mixdown.audio/unsubscribe/[token]",
  );
  expect(scrubText('fetch("/api/unsubscribe/t3?u=1")')).toBe('fetch("/api/unsubscribe/[token]")');
  expect(scrubText("path=/s/t4 next")).toBe("path=/s/[token] next");
  expect(scrubText("/s/t5")).toBe("/s/[token]");
  expect(scrubText("(/projects?x=1)")).toBe("(/projects)");
});

test("scrubText replaces every email address", () => {
  expect(
    scrubText("Can't send mail - all recipients were rejected: 550 5.1.1 <client.name+mix@example.test>: Recipient address rejected"),
  ).toBe("Can't send mail - all recipients were rejected: 550 5.1.1 <[email]>: Recipient address rejected");
  expect(scrubText("a@example.test, b@example.test")).toBe("[email], [email]");
  expect(scrubText("https://user@example.test/s/abc")).toBe("https://example.test/s/[token]");
  expect(scrubText("not@an-address")).toBe("not@an-address");
  expect(scrubText("to josé@example.test failed")).toBe("to [email] failed");
  expect(scrubText("to o'brien@example.test failed")).toBe("to [email] failed");
  expect(scrubText("to user@exämple.test failed")).toBe("to [email] failed");
  expect(scrubText("sent to a@example.test.")).toBe("sent to [email].");
  expect(scrubText("'a@example.test'")).toBe("'[email]'");
  expect(scrubText("`a@example.test`")).toBe("`[email]`");
  expect(scrubText("email=a@example.test")).toBe("[email]");
  expect(scrubText("from bounce+jdoe=client.test@example.test failed")).toBe("from [email] failed");
  expect(scrubText("SRS0=hash=tt=client.test=jdoe@example.test")).toBe("[email]");
  expect(scrubText('Key (email)=(a@example.test) already exists')).toBe("Key (email)=([email]) already exists");
});

test("scrubText cuts long text first, so a long unbroken token stays fast", () => {
  // The last token is under the cut and holds an @, so the email pattern runs on it: the slowest case left.
  for (const token of ["a=".repeat(50_000), "k&v".repeat(33_000), `${"a=".repeat(4_000)}x@example.test`]) {
    const started = Date.now();
    scrubText(token);
    expect(Date.now() - started).toBeLessThan(200);
  }
  expect(scrubText("a".repeat(8192))).toBe("a".repeat(8192));
  expect(scrubText("x ".repeat(5_000))).toBe(`${"x ".repeat(4_096)}${TRUNCATED}`);
});

test("scrubText never cuts inside an email address", () => {
  const address = "jane.doe@example.test";
  // The cut at 8192 keeps the address's first `kept` characters: inside the local part, just after @, mid-domain.
  for (const kept of [1, 6, 9, 13, 16]) {
    const text = `${"y".repeat(8192 - kept - 1)} ${address} tail`;
    const out = scrubText(text);
    expect(out).toBe(`${"y".repeat(8192 - kept - 1)} ${TRUNCATED}`);
  }
  // An apostrophe or brace inside the local part is not a place to cut.
  for (const [address, kept] of [["mary.o'neil@example.test", 7], ["a{b}c@example.test", 2], ["a{b}c@example.test", 4]] as const) {
    const out = scrubText(`${"y".repeat(8192 - kept - 1)} ${address} tail`);
    expect(out).toBe(`${"y".repeat(8192 - kept - 1)} ${TRUNCATED}`);
  }
});

test("scrubText leaves text with no URL or path alone", () => {
  expect(scrubText("")).toBe("");
  expect(scrubText("a/s/b is not a path")).toBe("a/s/b is not a path");
  expect(scrubText("ffmpeg exited with code 1")).toBe("ffmpeg exited with code 1");
});

test("scrubDeep scrubs strings at any depth and keeps other values", () => {
  const event = {
    transaction: "GET /s/abc",
    level: "error",
    count: 3,
    handled: false,
    missing: null,
    nothing: undefined,
    contexts: { nextjs: { request_path: "/s/abc?x=1" } },
    breadcrumbs: [{ data: { url: "https://mixdown.audio/s/abc" } }],
  };
  expect(scrubDeep(event)).toEqual({
    transaction: "GET /s/[token]",
    level: "error",
    count: 3,
    handled: false,
    missing: null,
    nothing: undefined,
    contexts: { nextjs: { request_path: "/s/[token]" } },
    breadcrumbs: [{ data: { url: "https://mixdown.audio/s/[token]" } }],
  });
});

test("scrubDeep turns an Error or class instance into its scrubbed string", () => {
  expect(scrubDeep({ arguments: [new Error("at /s/abc")] })).toEqual({ arguments: ["Error: at /s/[token]"] });
  expect(scrubDeep([new URL("https://mixdown.audio/s/abc?x=1")])).toEqual(["https://mixdown.audio/s/[token]"]);
});

test("scrubDeep doesn't change its input", () => {
  const input = { url: "/s/abc" };
  scrubDeep(input);
  expect(input.url).toBe("/s/abc");
});
