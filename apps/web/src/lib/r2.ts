import "server-only";
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

// Object storage for audio (ADR 0003). Cloudflare R2 in hosted environments; a local
// S3-compatible server (RustFS, started by `npm run db:start`) when R2_ENDPOINT is set.
// This is the ONLY module that may read R2 credentials.

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing env var ${name}. See apps/web/.env.example.`);
  return value;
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
 * Presigned PUT valid for 15 minutes. Content-Type and Content-Length are part of the signature,
 * so storage rejects any other type or size. (The SDK signs only content-length by default.)
 */
export async function presignUpload(key: string, contentType: string, size: number): Promise<string> {
  return getSignedUrl(
    s3(),
    new PutObjectCommand({ Bucket: bucket(), Key: key, ContentType: contentType, ContentLength: size }),
    { expiresIn: 15 * 60, signableHeaders: new Set(["content-type", "content-length"]) },
  );
}

/** Size and type of a stored object, or null if it doesn't exist. */
export async function statObject(key: string): Promise<{ size: number; contentType?: string } | null> {
  try {
    const head = await s3().send(new HeadObjectCommand({ Bucket: bucket(), Key: key }));
    return { size: head.ContentLength ?? 0, contentType: head.ContentType };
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
 * Deletes every object under `prefix` (a song's `{workspace_id}/{song_id}/`, ADR 0016). Only call it with a prefix
 * built from a row the caller just deleted through RLS. Lists and deletes in pages of up to 1000 (the S3 limit).
 * Returns how many objects were deleted; throws if listing or any delete fails.
 */
export async function deleteSongObjects(prefix: string): Promise<number> {
  // A prefix must name one song's folder: never the bucket root or a whole workspace.
  if (!/^[0-9a-f-]{36}\/[0-9a-f-]{36}\/$/i.test(prefix)) throw new Error(`Refusing to delete under prefix ${prefix}`);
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
