import { expect, test, type Page } from "@playwright/test";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { signIn } from "./mailpit";
import { DEV } from "./users";
import { addTrack, openAddTrack } from "./projects";
import { openShare } from "./share";
import { adminAddVersion, adminCreateTrack, adminSetClientAccess, adminSql } from "./tamper";

// Client previews made by the server (ADR 0026, #455). After an upload, the audio worker (started by finishUpload in
// after()) makes an AAC-LC preview at 192 kbit/s beside the original, and it lines up with the original within 10 ms
// (#159), whatever the original's format. A job that gave up shows "No client preview yet" and Try again. The worker
// route refuses a missing or wrong key. ffmpeg's own refusals (a playlist posing as a WAV) are unit tests
// (unit/audio-worker.spec.ts); the queue's rules are pgTAP (supabase/tests/database/preview_copies.test.sql).

test.describe.configure({ mode: "parallel" });

const FFMPEG = path.resolve(__dirname, "../../../node_modules/ffmpeg-static/ffmpeg");
const s3 = new S3Client({
  region: "us-east-1",
  endpoint: "http://127.0.0.1:55340",
  forcePathStyle: true,
  credentials: { accessKeyId: "mixdown-dev", secretAccessKey: "mixdown-dev-secret" },
});

type Row = { object_key: string; preview_object_key: string | null; preview_size_bytes: number | null; preview_sha256: string | null };

function versionRow(trackId: string): Row | null {
  const out = adminSql(
    `select json_build_object('object_key', object_key, 'preview_object_key', preview_object_key, 'preview_size_bytes', preview_size_bytes,
       'preview_sha256', preview_sha256) from public.versions where track_id = '${trackId}' order by version_number desc limit 1`,
  );
  return out ? (JSON.parse(out) as Row) : null;
}

async function download(key: string, to: string) {
  const out = await s3.send(new GetObjectCommand({ Bucket: "mixdown-local", Key: key }));
  writeFileSync(to, Buffer.from(await out.Body!.transformToByteArray()));
  return out;
}

/** Where the loudest sample is, in samples at 48 kHz, decoded as a player would (MP4 edit list, MP3 encoder delay). */
function peakAt(file: string): number {
  const pcm = execFileSync(FFMPEG, ["-hide_banner", "-loglevel", "error", "-i", file, "-ac", "1", "-ar", "48000", "-f", "s16le", "-"], {
    maxBuffer: 64 * 1024 * 1024,
  });
  let at = 0, peak = 0;
  for (let i = 0; i < pcm.length / 2; i++) {
    const v = Math.abs(pcm.readInt16LE(i * 2));
    if (v > peak) [peak, at] = [v, i];
  }
  return at;
}

async function uploadTrack(page: Page, file: { name: string; buffer: Buffer }) {
  await signIn(page, DEV);
  await openAddTrack(page);
  return addTrack(page, `Preview ${file.name} ${Date.now()}`, { name: file.name, mimeType: "application/octet-stream", buffer: file.buffer });
}

// Each format holds the same 2 s: silence with one click at exactly 1.000 s, so the preview's click must land within
// 10 ms of the original's (#159). Made here by the same ffmpeg; a tone fixture couldn't show an offset.
const FORMATS: Record<string, string[]> = {
  "click.wav": ["-c:a", "pcm_s24le"],
  "click.flac": ["-c:a", "flac"],
  "click.aiff": ["-c:a", "pcm_s16be"],
  "click.mp3": ["-c:a", "libmp3lame", "-b:a", "192k"],
  "click.m4a": ["-c:a", "aac", "-b:a", "192k"],
};
let scratch: string;
test.beforeAll(() => {
  scratch = mkdtempSync(path.join(os.tmpdir(), "mixdown-preview-e2e-"));
  for (const [name, codec] of Object.entries(FORMATS)) {
    execFileSync(FFMPEG, [
      "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "aevalsrc=if(eq(n\\,48000)\\,0.5\\,0)|if(eq(n\\,48000)\\,0.5\\,0):s=48000:d=2",
      ...codec, "-y", path.join(scratch, name),
    ]);
  }
});
test.afterAll(() => rmSync(scratch, { recursive: true, force: true }));

for (const name of Object.keys(FORMATS)) {
  test(`a ${path.extname(name).slice(1).toUpperCase()} upload gets an AAC preview beside it that lines up within 10 ms`, async ({ page }) => {
    const original = path.join(scratch, name);
    const trackId = await uploadTrack(page, { name, buffer: readFileSync(original) });

    await expect.poll(() => versionRow(trackId)?.preview_object_key ?? null, { timeout: 60_000 }).not.toBeNull();
    const row = versionRow(trackId)!;
    expect(row.preview_object_key).toBe(row.object_key.replace(/\.[a-z0-9]+$/, ".preview.m4a"));

    const preview = path.join(scratch, `${trackId}.m4a`);
    const got = await download(row.preview_object_key!, preview);
    expect(got.ContentType).toBe("audio/mp4");
    expect(got.ContentLength).toBe(row.preview_size_bytes);
    // `ffmpeg -i` with no output prints the stream and exits 1.
    const info = (() => {
      try {
        execFileSync(FFMPEG, ["-hide_banner", "-i", preview], { stdio: ["ignore", "pipe", "pipe"] });
        return "";
      } catch (e) {
        return String((e as { stderr?: Buffer }).stderr ?? "");
      }
    })();
    expect(info).toMatch(/Audio: aac \(LC\)/);
    expect(Math.abs(peakAt(preview) - peakAt(original))).toBeLessThanOrEqual(480); // 10 ms at 48 kHz

    // The row says nothing once the preview exists, on a project whose clients hear it.
    await adminSetClientAccess(adminSql(`select project_id from public.tracks where id = '${trackId}'`), "preview");
    await page.reload();
    await expect(page.getByTestId("preview-notice")).toHaveCount(0);
  });
}

test("a preview that gave up shows a retry, and Try again starts it again", async ({ page }) => {
  await signIn(page, DEV);
  const { id: trackId, project_id: projectId } = await adminCreateTrack(DEV, `Preview retry ${Date.now()}`);
  // A version whose original isn't in storage: its job can only fail. Five attempts used up: given up.
  await adminAddVersion(DEV, trackId);
  const giveUp = () =>
    adminSql(
      `update private.audio_jobs set attempts = 5, claimed_until = null, claim_id = null, next_attempt_at = null
       where version_id in (select id from public.versions where track_id = '${trackId}')`,
    );
  giveUp();
  await adminSetClientAccess(projectId, "preview");
  await page.goto(`/projects/${projectId}`);
  const notice = page.getByTestId("preview-notice");
  await expect(notice).toContainText("v1 · No client preview yet");

  await notice.getByRole("button", { name: "Try again" }).click();
  // Its attempts start again; the worker tries (and fails: no original), and it waits for its next retry.
  await expect(notice).toContainText("v1 · Making a 192 kbps preview for clients…");
  await expect(notice.getByRole("button", { name: "Try again" })).toHaveCount(0);
  expect(Number(adminSql(`select attempts from private.audio_jobs a join public.versions v on v.id = a.version_id where v.track_id = '${trackId}'`)))
    .toBeLessThan(5);

  // The page refreshes itself every 5 s while a preview is due or being made (ADR 0022; every 60 s while one waits out
  // its backoff): with the preview being made, giving up shows the retry without a reload. The job is leased, as a run
  // making it would: one only due could be claimed and failed by the worker another test started, and the page would
  // open on the 60 s pace (#808).
  adminSql(`update private.audio_jobs set attempts = 1, next_attempt_at = null, claimed_until = now() + interval '1 minute', claim_id = gen_random_uuid()
    where version_id in (select id from public.versions where track_id = '${trackId}')`);
  await page.reload();
  await expect(notice).toContainText("v1 · Making a 192 kbps preview for clients…");
  giveUp();
  await expect(notice).toContainText("v1 · No client preview yet", { timeout: 15_000 });
});

test("a version over 3 hours says it has no preview and why, with no Try again", async ({ page }) => {
  await signIn(page, DEV);
  const { id: trackId, project_id: projectId } = await adminCreateTrack(DEV, `Preview too long ${Date.now()}`);
  await adminAddVersion(DEV, trackId);
  adminSql(
    `update private.audio_jobs set attempts = 5, too_long = true, claimed_until = null, claim_id = null, next_attempt_at = null,
     last_error = 'too long: over 3 hours' where version_id in (select id from public.versions where track_id = '${trackId}')`,
  );
  await adminSetClientAccess(projectId, "preview");
  await page.goto(`/projects/${projectId}`);
  const notice = page.getByTestId("preview-notice");
  await expect(notice).toContainText("v1 · No client preview: longer than 3 hours");
  await expect(notice.getByRole("button", { name: "Try again" })).toHaveCount(0);
});

test("a full-quality project shows no preview line, and choosing Preview starts a given-up one again", async ({ page }) => {
  await signIn(page, DEV);
  const { id: trackId, project_id: projectId } = await adminCreateTrack(DEV, `Quiet preview ${Date.now()}`);
  await adminAddVersion(DEV, trackId);
  const job = `version_id in (select id from public.versions where track_id = '${trackId}')`;
  adminSql(`update private.audio_jobs set attempts = 5, claimed_until = null, claim_id = null, next_attempt_at = null where ${job}`);
  await page.goto(`/projects/${projectId}`);

  // The share dialog is there, so the page has loaded; the track's row says nothing about a preview (#847).
  const panel = await openShare(page);
  await expect(page.getByTestId("preview-notice")).toHaveCount(0);

  // Preview is refused while there's none, and the job that gave up starts again.
  await panel.getByRole("group", { name: "Get paid before files go out?" }).getByRole("button", { name: "Yes" }).click();
  await panel.getByRole("button", { name: "Lower-quality preview" }).click();
  await panel.getByRole("button", { name: "Create link" }).click();
  await expect(panel).toContainText("A track's preview is still being made.");
  expect(Number(adminSql(`select attempts from private.audio_jobs where ${job}`))).toBeLessThan(5);

  // Over 3 hours there will never be one, and the refusal says so.
  adminSql(`update private.audio_jobs set attempts = 5, too_long = true, claimed_until = null, claim_id = null, next_attempt_at = null where ${job}`);
  await panel.getByRole("button", { name: "Create link" }).click();
  await expect(panel).toContainText("A track is longer than 3 hours, so it can't have a preview.");
  expect(adminSql(`select client_access from public.projects where id = '${projectId}'`)).toBe("listen");
});

test("the worker route refuses a missing or wrong key", async ({ request }) => {
  expect((await request.post("/api/audio/work")).status()).toBe(401);
  expect((await request.post("/api/audio/work", { headers: { "x-audio-worker-key": "wrong" } })).status()).toBe(401);
  // The email worker's key is not the audio worker's.
  expect((await request.post("/api/audio/work", { headers: { "x-audio-worker-key": "local-dev-email-worker-key" } })).status()).toBe(401);
});
