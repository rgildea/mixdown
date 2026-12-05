import { expect, test, type Page } from "@playwright/test";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createHash } from "node:crypto";
import { signIn } from "./mailpit";
import { wavHeader } from "./share";
import { adminSql, isPreviewCall, replayAction, type ActionCall } from "./tamper";
import { DEV, DEV2 } from "./users";
import { openAddTrack, trackIdOf, TRACK_URL, uploadNextVersion } from "./projects";

// The preview copy (#455, ADR 0025, mockup B): after an upload is saved, the engineer's browser encodes a lossy copy
// (AAC where WebCodecs can, MP3 elsewhere: Chromium on Linux, so MP3 here) and adds it to the version. The copy's
// timeline must line up with the original's within 10 ms (#159, #432). A version left without one offers Make it now.

test.describe.configure({ mode: "parallel" });
test.setTimeout(90_000);

const s3 = new S3Client({
  endpoint: "http://127.0.0.1:55340",
  region: "auto",
  forcePathStyle: true,
  credentials: { accessKeyId: "mixdown-dev", secretAccessKey: "mixdown-dev-secret" },
});

const RATE = 48000;

/**
 * Two seconds of 16-bit 48 kHz stereo: a 440 Hz tone with three short noise bursts (at 0.4 s, 0.9 s and 1.5 s), so
 * the copy's offset from the original has one clear answer.
 */
function marked(seconds = 2): Buffer {
  const frames = RATE * seconds;
  const data = Buffer.alloc(frames * 4);
  let seed = 12345;
  for (let i = 0; i < frames; i++) {
    const t = i / RATE;
    let v = 0.2 * Math.sin(2 * Math.PI * 440 * t);
    if ([0.4, 0.9, 1.5].some((at) => t >= at && t < at + 0.02)) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      v += (seed / 0x7fffffff - 0.5) * 0.8;
    }
    const s = Math.round(v * 32767);
    data.writeInt16LE(s, i * 4);
    data.writeInt16LE(s, i * 4 + 2);
  }
  return Buffer.concat([wavHeader(data.length, 2, RATE, 16), data]);
}

type Preview = { object_key: string; preview_object_key: string | null; preview_size_bytes: number | null; preview_sha256: string | null; preview_codec: string | null };
const previewOf = (trackId: string): Preview =>
  JSON.parse(
    adminSql(
      `select row_to_json(v) from (select object_key, preview_object_key, preview_size_bytes, preview_sha256, preview_codec
         from public.versions where track_id = '${trackId}' order by version_number desc limit 1) v;`,
    ),
  );

async function stored(key: string): Promise<Buffer> {
  const res = await s3.send(new GetObjectCommand({ Bucket: "mixdown-local", Key: key }));
  return Buffer.from(await res.Body!.transformToByteArray());
}

/** Both files decoded by the browser at 48 kHz, left channel. */
async function decodeBoth(page: Page, a: Buffer, b: Buffer): Promise<[number[], number[]]> {
  return page.evaluate(
    async ([x, y]) => {
      const decode = async (b64: string) => {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const buf = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes.buffer);
        return Array.from(buf.getChannelData(0));
      };
      return [await decode(x), await decode(y)] as [number[], number[]];
    },
    [a.toString("base64"), b.toString("base64")],
  );
}

/** The lag (copy minus original, in samples, −max…max) where the copy best matches the original around its first burst. */
function offset(original: number[], copy: number[], max = 2400): number {
  const from = Math.round(0.38 * RATE);
  const to = Math.round(0.44 * RATE);
  let best = 0;
  let bestScore = -Infinity;
  for (let lag = -max; lag <= max; lag++) {
    let dot = 0;
    for (let i = from; i < to; i++) dot += original[i] * (copy[i + lag] ?? 0);
    if (dot > bestScore) {
      bestScore = dot;
      best = lag;
    }
  }
  return best;
}

async function addTrack(page: Page, title: string) {
  await openAddTrack(page);
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Mix").setInputFiles({ name: "marked.wav", mimeType: "audio/wav", buffer: marked() });
  await page.getByRole("button", { name: "Add track and upload" }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 30_000 });
  return trackIdOf(page.url());
}

test("after the upload is saved, the browser adds a preview copy that lines up with the original within 10 ms", async ({ page }) => {
  await signIn(page, DEV);
  const trackId = await addTrack(page, `Preview ${Date.now()}`);
  // The version plays before its copy is in (mockup B); the copy follows by itself.
  await expect(page.getByRole("region", { name: "Mix" })).toContainText("marked");
  await expect.poll(() => previewOf(trackId).preview_object_key, { timeout: 30_000 }).not.toBeNull();
  const row = previewOf(trackId);
  expect(row.preview_codec).toBe("mp3"); // Chromium on Linux can't encode AAC
  expect(row.preview_object_key).toBe(row.object_key.replace(/\.wav$/, ".preview.mp3"));
  const copy = await stored(row.preview_object_key!);
  expect(copy.length).toBe(row.preview_size_bytes);
  expect(createHash("sha256").update(copy).digest("hex")).toBe(row.preview_sha256);
  // Nothing left on the row once the copy is in.
  await expect(page.getByTestId("preview-status").filter({ visible: true })).toHaveCount(0);

  const [original, decoded] = await decodeBoth(page, marked(), copy);
  const lag = offset(original, decoded);
  expect(Math.abs(lag), `the copy is ${lag} samples off`).toBeLessThanOrEqual(RATE / 100); // 10 ms
});

test("a version left without a copy says so, and Make it now makes it from the stored file", async ({ page }) => {
  await signIn(page, DEV);
  // The copy's upload fails (as if the tab closed mid-way): the version is saved, the copy isn't.
  const block = (route: import("@playwright/test").Route) => route.abort();
  await page.route(/\.preview\.(mp3|m4a)\?/, block);
  const trackId = await addTrack(page, `Missing ${Date.now()}`);
  const status = page.getByTestId("preview-status").filter({ visible: true });
  await expect(status).toContainText("Preview copy missing", { timeout: 30_000 });
  await expect(status).toContainText("Clients on a Preview project can't play v1 until it is.");
  expect(previewOf(trackId).preview_object_key).toBeNull();

  // A reload (another visit) still offers it: the database is what says it's missing.
  await page.unroute(/\.preview\.(mp3|m4a)\?/, block);
  await page.reload();
  await expect(status).toContainText("Preview copy missing");
  await status.getByRole("button", { name: "Make it now" }).click();
  await expect.poll(() => previewOf(trackId).preview_object_key, { timeout: 30_000 }).not.toBeNull();
  await expect(status).toHaveCount(0);
});

test("a new version gets its own copy; the server refuses a copy for another studio's version", async ({ page, browser }) => {
  await signIn(page, DEV);
  const trackId = await addTrack(page, `Versions ${Date.now()}`);
  await expect.poll(() => previewOf(trackId).preview_object_key, { timeout: 30_000 }).not.toBeNull();
  await uploadNextVersion(page, 2, { name: "marked-v2.wav", mimeType: "audio/wav", buffer: marked(1) });
  await expect.poll(() => previewOf(trackId).preview_object_key ?? "", { timeout: 30_000 }).toMatch(/\/v2-.*\.preview\.mp3$/);

  // Another studio's member replays their own createPreviewUrl call for this version: refused, nothing signed.
  const versionId = adminSql(`select id from public.versions where track_id = '${trackId}' order by version_number desc limit 1;`).trim();
  const ctx = await browser.newContext();
  const other = await ctx.newPage();
  const calls: ActionCall[] = [];
  other.on("request", (r) => {
    if (r.method() === "POST" && r.headers()["next-action"] && isPreviewCall(r.postData())) calls.push({ url: r.url(), headers: r.headers() });
  });
  await signIn(other, DEV2);
  await addTrack(other, `Theirs ${Date.now()}`);
  await expect.poll(() => calls.length, { timeout: 30_000 }).toBeGreaterThan(0);
  const createPreviewUrl = calls[0]; // the first of the copy's two calls
  const answer = await replayAction(other.request, createPreviewUrl, [{ versionId, codec: "mp3", size: 1000, sha256: "a".repeat(64) }]);
  expect(answer).toMatchObject({ ok: false, error: "This version is gone, or isn't yours to change." });
  await ctx.close();
});
