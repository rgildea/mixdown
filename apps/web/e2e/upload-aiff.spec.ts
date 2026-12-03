import { expect, test, type Page } from "@playwright/test";
import { ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { createHash } from "node:crypto";
import path from "node:path";
import { signIn } from "./mailpit";
import { clientPage, createProjectLink, wav } from "./share";
import { adminVersionWaveform, adminSql, isFinishUpload, tamperAction } from "./tamper";
import { DEV } from "./users";
import { openAddTrack, trackIdOf, TRACK_URL, uploadNextVersion } from "./projects";

// AIFF uploads (#305, ADR 0021): the engineer's browser makes a FLAC playback copy in a Worker, both files upload, and
// every listener plays the copy. Fixtures are generated tones (`ffmpeg -f lavfi -i "aevalsrc=…"`, 16-bit 48 kHz stereo
// AIFF at −12 dBFS; a 32-bit float AIFF-C whose left channel goes to 1.25, so it clips), not music.
const FIXTURES = path.join(__dirname, "fixtures");

/** The page's audio element: plays from the copy, not the AIFF, and its bytes are a FLAC whose SHA-256 is on record. */
async function playsCopy(page: Page, seconds: number) {
  const audio = page.locator("audio").first();
  await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => a.duration), { timeout: 15_000 }).toBeCloseTo(seconds, 0);
  const src = await audio.evaluate((a: HTMLAudioElement) => a.currentSrc);
  expect(new URL(src).pathname).toMatch(/\/v\d+-[0-9a-f-]{36}\.play\.flac$/);
  await audio.evaluate((a: HTMLAudioElement) => { a.muted = true; return a.play(); });
  await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThan(0.2);
  return src;
}

const playbackRow = (trackId: string) =>
  JSON.parse(
    adminSql(
      `select row_to_json(v) from (select mime_type, object_key, playback_object_key, playback_size_bytes, playback_sha256,
         pcm_md5, playback_kind, playback_clipped_samples, source_sample_format, source_bits from public.versions where track_id = '${trackId}') v;`,
    ),
  ) as {
    mime_type: string;
    object_key: string;
    playback_object_key: string;
    playback_size_bytes: number;
    playback_sha256: string;
    pcm_md5: string;
    playback_kind: string;
    playback_clipped_samples: number;
    source_sample_format: string;
    source_bits: number;
  };

async function addTrack(page: Page, file: string) {
  await openAddTrack(page);
  await page.getByLabel("Title").fill(`AIFF ${file} ${Date.now()}`);
  await page.getByLabel("Mix").setInputFiles(path.join(FIXTURES, file));
  await expect(page.getByText(`Ready to upload: ${file}`)).toBeVisible();
}

test("an AIFF uploads with its lossless FLAC copy, and the engineer and the client play the copy", async ({ page, browser }) => {
  await signIn(page, DEV);
  await addTrack(page, "tone-3s.aiff");
  await expect(page.getByText("listeners will hear a 24-bit preview")).toHaveCount(0); // 16-bit: no line
  await page.getByRole("button", { name: "Add track and upload" }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 30_000 });
  await expect(page.getByRole("region", { name: "Mix" })).toContainText("tone-3s.aiff");

  const trackId = trackIdOf(page.url());
  const row = playbackRow(trackId);
  expect(row).toMatchObject({
    mime_type: "audio/aiff",
    playback_kind: "lossless",
    playback_clipped_samples: 0,
    source_sample_format: "int", // the AIFF's own format, from its header (#227)
    source_bits: 16,
  });
  await expect(page.getByTestId("playback-tag")).toHaveText("Lossless");
  expect(row.object_key).toMatch(/\.aiff$/);
  expect(row.playback_object_key).toBe(row.object_key.replace(/\.aiff$/, ".play.flac"));
  // The AIFF's samples, as FLAC lays them out: ffmpeg's `-f s16le` MD5 of the fixture.
  expect(row.pcm_md5).toBe("bbaef5e8989353a36f578ff4fe0be7ef");

  // Waveform and loudness from the AIFF itself (the scanner reads big-endian samples).
  const stored = await adminVersionWaveform(trackId);
  expect(stored.duration_ms).toBe(3000);
  expect(stored.peaks).toHaveLength(2000);
  expect(stored.sample_peak_dbfs).toBeCloseTo(-12, 0);
  await expect(page.getByTestId("waveform")).toHaveAttribute("data-ready", "true");

  const src = await playsCopy(page, 3);
  const copy = Buffer.from(await (await fetch(src)).arrayBuffer());
  expect(copy.subarray(0, 4).toString("latin1")).toBe("fLaC");
  expect(copy.length).toBe(row.playback_size_bytes);
  expect(createHash("sha256").update(copy).digest("hex")).toBe(row.playback_sha256);

  const { sharePath } = await createProjectLink(page);
  const { ctx, page: client } = await clientPage(browser);
  await client.goto(sharePath);
  await client.getByRole("button", { name: "Listen" }).click();
  await expect(client).toHaveURL(/\/review\//);
  // The client sees the same tag (#227), and keyboard focus opens its tooltip.
  const tag = client.getByTestId("playback-tag");
  await expect(tag).toHaveText("Lossless");
  await tag.focus();
  await expect(client.getByRole("tooltip")).toContainText("You're hearing a FLAC copy, checked to match it sample for sample.");
  await playsCopy(client, 3);
  await ctx.close();
});

test("a 32-bit float AIFF is said to play as a 24-bit preview on pick, and its clipped samples are counted", async ({ page }) => {
  await signIn(page, DEV);
  await addTrack(page, "tone-1s-float-clipped.aif");
  await expect(
    page.getByText("32-bit float AIFF: listeners will hear a 24-bit preview made from it. Your file is stored as uploaded."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Add track and upload" }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 30_000 });
  const row = playbackRow(trackIdOf(page.url()));
  expect(row.playback_kind).toBe("preview_24bit");
  expect(row.playback_clipped_samples).toBeGreaterThan(1000); // exact count: unit/playback-copy.spec.ts
  expect(row).toMatchObject({ source_sample_format: "float", source_bits: 32 });
  // What's playing (#227): the tag names the source in its tooltip (a tap opens it), and the studio sees the clip note.
  const tag = page.getByTestId("playback-tag");
  await expect(tag).toHaveText("24-bit preview");
  await tag.click();
  await expect(page.getByRole("tooltip")).toContainText("The studio's file is 32-bit float. You're hearing it rounded to 24 bits");
  await page.getByRole("heading").first().click(); // a click elsewhere closes it
  await expect(page.getByRole("tooltip")).toBeHidden();
  await expect(page.getByTestId("clip-note")).toHaveText(
    `Listeners hear a 24-bit preview of this 32-bit float file. ${row.playback_clipped_samples.toLocaleString("en-US")} samples clipped in the preview because the mix goes above 0 dBFS; your uploaded file is untouched. For a clean preview, export with a little headroom.`,
  );
  await playsCopy(page, 1);
});

test("if the encoder can't start, Try again makes the copy again and the upload goes through", async ({ page }) => {
  await signIn(page, DEV);
  // The first Worker the page starts throws (as when the browser refuses one); later ones are real.
  await page.addInitScript(() => {
    const Real = window.Worker;
    let tries = 0;
    window.Worker = function (url: string | URL, opts?: WorkerOptions) {
      (window as unknown as { workerTries: number }).workerTries = ++tries;
      if (tries === 1) throw new Error("no worker");
      return new Real(url, opts);
    } as unknown as typeof Worker;
  });
  await addTrack(page, "tone-3s.aiff");
  await page.getByRole("button", { name: "Add track and upload" }).click();
  await expect(page.getByText("Couldn't prepare this AIFF for playback. Try again, or export it as WAV or FLAC.")).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 30_000 });
  expect(playbackRow(trackIdOf(page.url())).playback_kind).toBe("lossless");
  expect(await page.evaluate(() => (window as unknown as { workerTries: number }).workerTries)).toBe(2);
  await playsCopy(page, 3);
});

test("a compressed AIFF-C is refused when picked, with what to export instead", async ({ page }) => {
  await signIn(page, DEV);
  await openAddTrack(page);
  await page.getByLabel("Mix").setInputFiles(path.join(FIXTURES, "tone-1s-ima4.aif"));
  await expect(page.getByText("Compressed AIFF-C (ima4) can't be uploaded. Export it as AIFF, WAV or FLAC.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add track and upload" })).toBeDisabled();
});

test("the server refuses an AIFF without its playback copy, a copy at another key, or a wrong format", async ({ page }) => {
  await signIn(page, DEV);
  await tamperAction(page, isFinishUpload, (a) => {
    const rest = { ...a };
    delete rest.playback;
    return rest;
  });
  await addTrack(page, "tone-3s.aiff");
  await page.getByRole("button", { name: "Add track and upload" }).click();
  await expect(page.getByText("Invalid upload.")).toBeVisible({ timeout: 30_000 });

  await page.unrouteAll();
  await tamperAction(page, isFinishUpload, (a) => ({
    ...a,
    playback: { ...(a.playback as object), key: String(a.key).replace(/v(\d+)-[0-9a-f-]{36}/, `v$1-${crypto.randomUUID()}`).replace(/\.aiff$/, ".play.flac") },
  }));
  await addTrack(page, "tone-3s.aiff");
  await page.getByRole("button", { name: "Add track and upload" }).click();
  await expect(page.getByText("Invalid upload.")).toBeVisible({ timeout: 30_000 });

  // A 16-bit AIFF whose format is claimed as 32-bit float (#227): the tooltip would say the wrong thing.
  await page.unrouteAll();
  await tamperAction(page, isFinishUpload, (a) => ({
    ...a,
    playback: { ...(a.playback as object), source: { format: "float", bits: 32 } },
  }));
  await addTrack(page, "tone-3s.aiff");
  await page.getByRole("button", { name: "Add track and upload" }).click();
  await expect(page.getByText("Invalid upload.")).toBeVisible({ timeout: 30_000 });
});

test("deleting an AIFF version deletes its playback copy from storage too", async ({ page }) => {
  const s3 = new S3Client({
    region: "us-east-1",
    endpoint: "http://127.0.0.1:55340",
    forcePathStyle: true,
    credentials: { accessKeyId: "mixdown-dev", secretAccessKey: "mixdown-dev-secret" },
  });
  const objects = async (trackId: string) =>
    ((await s3.send(new ListObjectsV2Command({ Bucket: "mixdown-local", Prefix: adminSql(`select workspace_id || '/' || id || '/' from public.tracks where id = '${trackId}'`) }))).Contents ?? [])
      .map((o) => o.Key!.split("/").pop()!.replace(/-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/, "-uuid"))
      .sort();

  await signIn(page, DEV);
  await addTrack(page, "tone-3s.aiff");
  await page.getByRole("button", { name: "Add track and upload" }).click();
  await expect(page).toHaveURL(TRACK_URL, { timeout: 30_000 });
  const trackId = trackIdOf(page.url());
  await uploadNextVersion(page, 2, { name: "mix v2.wav", mimeType: "audio/wav", buffer: wav(3) });
  await expect(page.getByRole("region", { name: "Mix" })).toContainText("mix v2.wav", { timeout: 30_000 });
  expect(await objects(trackId)).toEqual(["v1-uuid.aiff", "v1-uuid.play.flac", "v2-uuid.wav"]);

  // Delete v1 from Manage versions (the deleteVersion Server Action).
  await page.getByRole("button", { name: /^Mix version/ }).click();
  await page.getByRole("button", { name: "Manage versions…" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("listitem", { name: "v1", exact: true }).getByRole("button", { name: "Delete v1" }).click();
  await dialog.getByRole("button", { name: "Delete v1" }).click();
  await expect(dialog.getByText("Deleted v1.", { exact: true })).toBeVisible();
  expect(await objects(trackId)).toEqual(["v2-uuid.wav"]);
});
