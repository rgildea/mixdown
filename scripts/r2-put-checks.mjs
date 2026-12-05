// Checks two things the upload retry (#21, ADR 0003 step 3) relies on, against the storage the env points at:
// 1. A presigned PUT that signs `If-None-Match: *` fails its signature without the header, writes once with it, and
//    is refused (412) once an object is at the key. The 200 and 412 must carry the bucket's CORS header for a browser
//    Origin (a 412 the browser can't read would look like a network error). R2 sends none on a signature-error 403
//    (seen 2026-12-05), so the browser retries that one twice before "Try again": reported, not failed (ADR 0003).
// 2. Storage checks a presigned URL's expiry when the request STARTS: a PUT that begins before expiry and is still
//    sending after it succeeds (extra files get a 60-minute URL on that basis, ADR 0025).
// Writes and deletes two small objects (one a few bytes, one 64 KB) under `r2-put-checks/`. Needs R2_ACCOUNT_ID (or R2_ENDPOINT for local
// RustFS), R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET, e.g. `node --env-file=<file> scripts/r2-put-checks.mjs`.
import { createHash } from "node:crypto";
import { DeleteObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const need = (name) => process.env[name] || (console.error(`Missing ${name}`), process.exit(2));
const local = process.env.R2_ENDPOINT;
const s3 = new S3Client({
  region: local ? "us-east-1" : "auto",
  endpoint: local ?? `https://${need("R2_ACCOUNT_ID")}.r2.cloudflarestorage.com`,
  forcePathStyle: Boolean(local),
  credentials: { accessKeyId: need("R2_ACCESS_KEY_ID"), secretAccessKey: need("R2_SECRET_ACCESS_KEY") },
  requestChecksumCalculation: "WHEN_REQUIRED",
  responseChecksumValidation: "WHEN_REQUIRED",
});
const Bucket = need("R2_BUCKET");
/** An origin the bucket CORS allows (infra/r2-cors.json), sent as a browser would. */
const ORIGIN = process.env.R2_CHECK_ORIGIN ?? (local ? "http://localhost:3000" : "https://mixdown.audio");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The same signing as `presignUpload` in apps/web/src/lib/r2.ts. */
async function sign(Key, body, expiresIn, ifNoneMatch) {
  const checksum = createHash("sha256").update(body).digest("base64");
  const url = await getSignedUrl(
    s3,
    new PutObjectCommand({
      Bucket, Key, ContentType: "audio/mpeg", ContentLength: body.length, ChecksumSHA256: checksum,
      ...(ifNoneMatch ? { IfNoneMatch: "*" } : {}),
    }),
    {
      expiresIn,
      signableHeaders: new Set(["content-type", "content-length", "x-amz-checksum-sha256", ...(ifNoneMatch ? ["if-none-match"] : [])]),
      unhoistableHeaders: new Set(["x-amz-checksum-sha256"]),
    },
  );
  return { url, headers: { "content-type": "audio/mpeg", "x-amz-checksum-sha256": checksum } };
}

let failed = 0;
const expect = (what, got, want) => {
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}: ${got}${ok ? "" : ` (expected ${want})`}`);
};
/** The status, and whether a browser at ORIGIN could read it (the response allows that origin). */
const readable = (r) => {
  const allowed = r.headers.get("access-control-allow-origin");
  return `HTTP ${r.status}, ${allowed === ORIGIN || allowed === "*" ? "readable" : "hidden"} from ${ORIGIN}`;
};
const keys = [];
const key = (name) => (keys.push(`r2-put-checks/${Date.now()}-${name}.mp3`), keys.at(-1));

try {
  // 1. If-None-Match.
  const body = Buffer.from(`r2 put checks ${Date.now()}`);
  const k1 = key("if-none-match");
  const { url, headers } = await sign(k1, body, 300, true);
  const put = (extra) =>
    fetch(url, { method: "PUT", body, headers: { ...headers, origin: ORIGIN, ...extra } }).then(readable);
  const ok = (status) => `HTTP ${status}, readable from ${ORIGIN}`;
  const refused = await put({});
  expect("signed If-None-Match, header left out", refused.replace(/, (readable|hidden) from .*/, ""), "HTTP 403");
  console.log(`     (${refused}: hidden means a browser retries it as a network error)`);
  expect("signed If-None-Match, sent, no object yet", await put({ "if-none-match": "*" }), ok(200));
  expect("signed If-None-Match, sent, object exists", await put({ "if-none-match": "*" }), ok(412));

  // 2. Expiry checked at the start: a 5-second URL, a body that takes ~12 s to send.
  const slow = Buffer.alloc(64 * 1024, 7);
  const k2 = key("slow");
  const s = await sign(k2, slow, 5, false);
  const chunks = 12;
  let i = 0;
  const stream = new ReadableStream({
    async pull(c) {
      if (i === chunks) return c.close();
      c.enqueue(slow.subarray(Math.floor((i * slow.length) / chunks), Math.floor(((i + 1) * slow.length) / chunks)));
      i++;
      await sleep(1000);
    },
  });
  const started = Date.now();
  const status = await fetch(s.url, {
    method: "PUT", body: stream, duplex: "half", headers: { ...s.headers, "content-length": String(slow.length) },
  }).then((r) => `HTTP ${r.status}`);
  expect(`5-second URL, PUT still sending after ${Math.round((Date.now() - started) / 1000)} s`, status, "HTTP 200");
} finally {
  for (const Key of keys) await s3.send(new DeleteObjectCommand({ Bucket, Key })).catch(() => {});
}
process.exit(failed ? 1 : 0);
