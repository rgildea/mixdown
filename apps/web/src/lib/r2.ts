import "server-only";
import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { createReadStream } from "node:fs";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { sha256Base64ToHex, sha256HexToBase64 } from "./sha256";

// Object storage for audio (ADR 0003). Cloudflare R2 in hosted environments; a local
// S3-compatible server (RustFS, started by `npm run db:start`) when R2_ENDPOINT is set.
// This is the ONLY module that may read R2 credentials.

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing env var ${name}. See apps/web/.env.example.`);
  return value;
}

/** Is storage the local stack's (R2_ENDPOINT set, plain HTTP)? Hosted environments never set it. */
export function storageIsLocal(): boolean {
  return Boolean(process.env.R2_ENDPOINT);
}

let client: S3Client | undefined;

function s3(): S3Client {
  if (client) return client;
  const localEndpoint = process.env.R2_ENDPOINT;
  client = new S3Client({
    region: localEndpoint ? "us-east-1" : "auto",
    endpoint: localEndpoint ?? `https://${required("R2_ACCOUNT_ID")}.r2.cloudflarestorage.com`,
    forcePathStyle: Boolean(localEndpoint),
    credentials: {
      accessKeyId: required("R2_ACCESS_KEY_ID"),
      secretAccessKey: required("R2_SECRET_ACCESS_KEY"),
    },
    // Don't add SDK checksum parameters to presigned URLs; the browser can't compute them.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  return client;
}

const bucket = () => required("R2_BUCKET");

/**
 * Presigned PUT valid for 15 minutes. Content-Type, Content-Length and the file's SHA-256 are part of the
 * signature, so storage rejects any other type, size or bytes (#170): the browser must send
 * `x-amz-checksum-sha256: <checksum>`, and storage recomputes the hash of what arrives (BadDigest if it differs).
 * So a reused URL can only ever write this exact file to this key. (The SDK signs only content-length by
 * default, and would move the checksum into the query string unless told not to.)
 *
 * `ifNoneMatch` (a re-signed retry for a key issued earlier, #21): signs `If-None-Match: *` too, so storage refuses
 * the PUT (412) if an object is already at the key, and a PUT that leaves the header out fails its signature. It is
 * listed in `signableHeaders` on purpose (SDK 3.x signs it from the command today; the list keeps that from resting on
 * a default), and the E2E test "a re-signed PUT sent without If-None-Match fails its signature" proves it.
 *
 * `expiresIn`: 15 minutes for audio; 60 for an extra delivery file (#358, up to 2 GB: ~30 min on a slow connection; storage
 * checks the expiry when the request starts, ADR 0003).
 */
export async function presignUpload(
  key: string,
  contentType: string,
  size: number,
  sha256Hex: string,
  { ifNoneMatch = false, expiresIn = 15 * 60 }: { ifNoneMatch?: boolean; expiresIn?: number } = {},
) {
  const checksum = sha256HexToBase64(sha256Hex);
  const url = await getSignedUrl(
    s3(),
    new PutObjectCommand({
      Bucket: bucket(),
      Key: key,
      ContentType: contentType,
      ContentLength: size,
      ChecksumSHA256: checksum,
      ...(ifNoneMatch ? { IfNoneMatch: "*" } : {}),
    }),
    {
      expiresIn,
      signableHeaders: new Set(["content-type", "content-length", "x-amz-checksum-sha256", ...(ifNoneMatch ? ["if-none-match"] : [])]),
      unhoistableHeaders: new Set(["x-amz-checksum-sha256"]),
    },
  );
  return { url, checksum };
}

/**
 * Size, type and storage's own SHA-256 (hex, #170) of a stored object, or null if it doesn't exist. `sha256` is
 * null when storage has no SHA-256 checksum for it (an object not uploaded through a checksummed URL).
 */
export async function statObject(
  key: string,
): Promise<{ size: number; contentType?: string; sha256: string | null } | null> {
  try {
    const head = await s3().send(new HeadObjectCommand({ Bucket: bucket(), Key: key, ChecksumMode: "ENABLED" }));
    return { size: head.ContentLength ?? 0, contentType: head.ContentType, sha256: sha256Base64ToHex(head.ChecksumSHA256) };
  } catch (e) {
    if ((e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return null;
    throw e;
  }
}

/** Presigned GET valid for 1 hour, for <audio> playback (issue #7). */
export async function presignPlayback(key: string): Promise<string> {
  return getSignedUrl(s3(), new GetObjectCommand({ Bucket: bucket(), Key: key }), { expiresIn: 60 * 60 });
}

/**
 * Presigned GET valid for 5 minutes that saves the object as a file (#92): storage answers with `contentDisposition`
 * (an `attachment` value from `attachmentDisposition`), so the browser downloads it instead of playing it. The caller
 * opens it straight away; the short life keeps a copied link from outliving the click.
 */
export async function presignDownload(key: string, contentDisposition: string): Promise<string> {
  return getSignedUrl(s3(), new GetObjectCommand({ Bucket: bucket(), Key: key, ResponseContentDisposition: contentDisposition }), {
    expiresIn: 5 * 60,
  });
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** A folder the ledger names (ADR 0027): a track's `{workspace}/{track}/` or a project's `{workspace}/{project}/files/`. */
const FOLDER = new RegExp(`^${UUID}/${UUID}/(files/)?$`);
/** One object in such a folder: a version's file, copy or preview, or an extra file. Never a folder or the bucket root. */
const OBJECT = new RegExp(`^${UUID}/${UUID}/(v[1-9][0-9]*-${UUID}(\\.[a-z0-9]+)+|files/${UUID})$`);

/**
 * The audio worker's delete (ADR 0027, point 4), the only way audio leaves storage: one object, or every object under a
 * folder, at a key the database's ledger handed out (`audio_claim_storage`). A missing object is a success. Lists and
 * deletes a folder in pages of up to 1000 (the S3 limit). Throws if a key isn't one of ours, or if storage fails.
 */
export async function deleteStored(key: string): Promise<void> {
  if (FOLDER.test(key)) {
    await deleteUnder(key);
    return;
  }
  if (!OBJECT.test(key)) throw new Error(`Refusing to delete ${key}`);
  await s3().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }));
}

async function deleteUnder(prefix: string): Promise<number> {
  let deleted = 0;
  let token: string | undefined;
  do {
    const page = await s3().send(new ListObjectsV2Command({ Bucket: bucket(), Prefix: prefix, ContinuationToken: token }));
    const keys = (page.Contents ?? []).flatMap((o) => (o.Key ? [{ Key: o.Key }] : []));
    if (keys.length > 0) {
      const res = await s3().send(new DeleteObjectsCommand({ Bucket: bucket(), Delete: { Objects: keys, Quiet: true } }));
      if (res.Errors?.length) throw new Error(`R2 refused to delete ${res.Errors.length} object(s): ${res.Errors[0].Code}`);
      deleted += keys.length;
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return deleted;
}

/**
 * The audio worker's write (ADR 0026, #455): a client preview from the function's /tmp, at the key the database built
 * (`audio_claim_job`). Storage checks the bytes against the SHA-256 (#170) and `If-None-Match: *` means it never
 * overwrites: a PUT to a key that already holds an object fails with 412, which the worker treats as already done.
 */
export async function putPreviewObject(key: string, filePath: string, size: number, sha256Hex: string): Promise<void> {
  if (!/^[0-9a-f-]{36}\/[0-9a-f-]{36}\/v[1-9][0-9]*-[0-9a-f-]{36}\.preview\.m4a$/i.test(key)) {
    throw new Error(`Refusing to write ${key}`);
  }
  await s3().send(
    new PutObjectCommand({
      Bucket: bucket(),
      Key: key,
      Body: createReadStream(filePath),
      ContentLength: size,
      ContentType: "audio/mp4",
      ChecksumSHA256: sha256HexToBase64(sha256Hex),
      IfNoneMatch: "*",
    }),
  );
}

