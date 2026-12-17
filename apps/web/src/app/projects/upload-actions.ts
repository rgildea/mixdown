"use server";

import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getCurrentWorkspace } from "@/lib/workspace";
import { checkUpload, MAX_COPY_BYTES, needsPlaybackCopy } from "@/lib/upload-rules";
import { presignUpload, statObject } from "@/lib/r2";
import { pokeAudioWorker } from "@/lib/audio-worker-poke";
import { earlyStorageRefusal, reserveStorage } from "@/lib/storage";
import { UPLOAD_EXPIRED } from "@/lib/storage-rules";
import { checkWaveform } from "@/lib/waveform-rules";
import { checkFileInfo } from "@/lib/file-info-rules";
import { isSha256Hex } from "@/lib/sha256";
import { isUuid } from "@/lib/comment-rules";
import { renderAsk } from "@/lib/delivery-rules";
import type { ReviewStatusRow } from "@/lib/review-rules";
import { isMd5Hex } from "@/lib/md5";
import { isPreview } from "@/lib/pcm-format";
import { playbackKeyFor, versionFromKey, versionKeyPrefix, versionNameFromFile } from "@/lib/version-rules";

// Uploading a mix to a track: its first version (the New project and Add tracks dialogs, #534) or v2, v3… (project page, #113, #246).
// An AIFF also uploads its FLAC playback copy, made in the browser (ADR 0021, #305): one more presigned PUT beside the
// original's, and one finishUpload that checks both objects and saves them in one row.
// Server Actions are public endpoints and their arguments are untrusted (anyone can POST them).
// Each one authorizes itself and validates everything it is given. Upload flow: ADR 0003.

/**
 * `retryable`: whether trying again might work (drives the "Try again" button). `restart` (finishUpload
 * only): try again with a fresh upload; otherwise a retry re-sends the finish for the same key, so a
 * finish whose response was lost is never saved twice.
 */
export type Result<T> = ({ ok: true } & T) | { ok: false; error: string; retryable: boolean; restart?: boolean };
const fail = (error: string, retryable = false) => ({ ok: false as const, error, retryable });
const failRestart = (error: string) => ({ ok: false as const, error, retryable: true, restart: true });
/** "The file to deliver instead of vM", answered on a page that's out of date (#585). */
const STALE_RENDER = "This track changed since the page loaded. Reload the page and upload again.";

/**
 * A track the current user may upload to: visible through RLS AND in the user's own workspace.
 * Read access alone isn't enough: share-link clients can read tracks (ADR 0005).
 */
async function uploadableTrack(trackId: unknown) {
  if (typeof trackId !== "string") return null;
  const workspace = await getCurrentWorkspace(); // authenticates (redirects if signed out)
  const supabase = await createClient();
  const { data } = await supabase.from("tracks").select("id, workspace_id, project_id").eq("id", trackId).maybeSingle();
  return data && data.workspace_id === workspace.id ? data : null;
}

/** Whether a version of the track already holds this key (a finish that succeeded, retried). Errors count as no. */
async function savedKey(trackId: string, key: string): Promise<boolean> {
  const supabase = await createClient();
  const { data } = await supabase.from("versions").select("id").eq("track_id", trackId).eq("object_key", key).maybeSingle();
  return !!data;
}

/**
 * The number this track's next version gets: its counter (#138), read from the database. Numbers are never reused, so a
 * deleted top version's number isn't handed out again; the insert trigger refuses any other number (23505).
 */
async function nextVersion(trackId: string): Promise<number | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("tracks").select("next_version_number").eq("id", trackId).maybeSingle();
  if (error || !data) {
    if (error) console.error("nextVersion:", error.code, error.message);
    return null;
  }
  return data.next_version_number;
}

/** A playback copy's size and SHA-256, as the browser made it (#305). */
type CopyFile = { size: number; sha256: string };
const isCopyFile = (c: unknown): c is CopyFile =>
  typeof c === "object" && c !== null &&
  Number.isSafeInteger((c as CopyFile).size) && (c as CopyFile).size > 0 && (c as CopyFile).size <= MAX_COPY_BYTES &&
  isSha256Hex((c as CopyFile).sha256);

/** What finishUpload needs about an AIFF's copy: the key it was uploaded to, and the checks' results (ADR 0021). */
type CopyFinish = CopyFile & {
  key: string;
  pcmMd5: string;
  kind: "lossless" | "preview_24bit";
  clippedSamples: number;
  /** The AIFF's own format from its header (#227), for the what's-playing tooltip. */
  source: { format: "int" | "float"; bits: number };
};
/** An AIFF's format as its header can state it (float 32 or 64 bits, integer 1 to 32), matching the copy's kind. */
const isSource = (s: unknown, kind: CopyFinish["kind"]) => {
  if (typeof s !== "object" || s === null) return false;
  const { format, bits } = s as CopyFinish["source"];
  const valid =
    (format === "float" && (bits === 32 || bits === 64)) ||
    (format === "int" && Number.isSafeInteger(bits) && bits >= 1 && bits <= 32);
  return valid && kind === (isPreview({ kind: format, bits }) ? "preview_24bit" : "lossless");
};
const isCopyFinish = (c: unknown): c is CopyFinish =>
  isCopyFile(c) &&
  typeof (c as CopyFinish).key === "string" &&
  isMd5Hex((c as CopyFinish).pcmMd5) &&
  ((c as CopyFinish).kind === "lossless" || (c as CopyFinish).kind === "preview_24bit") &&
  Number.isSafeInteger((c as CopyFinish).clippedSamples) &&
  (c as CopyFinish).clippedSamples >= 0 &&
  ((c as CopyFinish).kind === "preview_24bit" || (c as CopyFinish).clippedSamples === 0) &&
  isSource((c as CopyFinish).source, (c as CopyFinish).kind);

const COPY_TYPE = "audio/flac";

export async function createUploadUrl(input: {
  trackId: string;
  filename: string;
  size: number;
  /** The file's SHA-256, hashed by the browser before the upload (#170). Signed into the URL: storage checks it. */
  sha256: string;
  /** An AIFF's FLAC playback copy (#305): required for AIFF, refused for anything else. */
  playback?: CopyFile;
}): Promise<
  Result<{
    url: string;
    key: string;
    contentType: string;
    checksum: string;
    versionNumber: number;
    /** The copy's own URL, key and checksum, for an AIFF. */
    playback?: { url: string; key: string; contentType: string; checksum: string };
  }>
> {
  const check = checkUpload({ name: input?.filename, size: input?.size });
  if (!check.ok) return fail(check.error);
  if (!isSha256Hex(input.sha256)) return fail("Invalid upload.");
  const copy = needsPlaybackCopy(check.contentType);
  if (copy ? !isCopyFile(input.playback) : input.playback != null) return fail("Invalid upload.");

  const track = await uploadableTrack(input.trackId);
  if (!track) return fail("Track not found.");

  // The number is claimed here, in the key, and confirmed when the upload finishes (the insert trigger takes the
  // track's counter and refuses any other number, deciding between two uploads that claimed the same one).
  const n = await nextVersion(track.id);
  if (n === null) return fail("Couldn't start the upload. Try again.", true);

  const key = `${versionKeyPrefix(track, n)}${randomUUID()}.${check.ext}`;
  const copyKey = copy && input.playback ? playbackKeyFor(key, track)! : null;
  // Room in the workspace for both files, reserved before anything is signed (ADR 0027): the database decides.
  const reserved = await reserveStorage(
    copyKey && input.playback ? [{ key, size: input.size }, { key: copyKey, size: input.playback.size }] : [{ key, size: input.size }],
    input.size,
  );
  if (!reserved.ok) return reserved;
  try {
    const { url, checksum } = await presignUpload(key, check.contentType, input.size, input.sha256);
    let playback;
    if (copyKey && input.playback) {
      const signed = await presignUpload(copyKey, COPY_TYPE, input.playback.size, input.playback.sha256);
      playback = { url: signed.url, key: copyKey, contentType: COPY_TYPE, checksum: signed.checksum };
    }
    return { ok: true, url, key, contentType: check.contentType, checksum, versionNumber: n, playback };
  } catch (e) {
    console.error("createUploadUrl:", e);
    return fail("Couldn't start the upload. Try again.", true);
  }
}

/** A PUT signed again by `resignUpload`, or `stored` when its object already reached storage (nothing to send). */
export type Resigned = { url: string; contentType: string; checksum: string } | { stored: true };

/**
 * A failed upload PUT, signed again for the SAME key (#21, ADR 0003 step 3), so the automatic retry neither claims a new
 * version number nor leaves the first object behind as an orphan. `resend` names the PUTs that failed: the original,
 * an AIFF's playback copy, or both. The key comes from the browser, so this checks more than `finishUpload` does: the
 * key's track folder is in the caller's own workspace, no version holds the key, and for each PUT asked for there is
 * no object at its key yet (one that arrived although its response was lost comes back as `stored`). The URL signs
 * `If-None-Match: *` as well, so storage itself refuses to write over an object that is there by the time it arrives:
 * a saved version's bytes, and so its SHA-256, can never be replaced.
 */
export async function resignUpload(input: {
  trackId: string;
  key: string;
  filename: string;
  size: number;
  sha256: string;
  playback?: CopyFile;
  resend: { original: boolean; copy: boolean };
}): Promise<Result<{ original?: Resigned; playback?: Resigned }>> {
  const check = checkUpload({ name: input?.filename, size: input?.size });
  if (!check.ok) return fail(check.error);
  if (!isSha256Hex(input.sha256)) return fail("Invalid upload.");
  const copy = needsPlaybackCopy(check.contentType);
  if (copy ? !isCopyFile(input.playback) : input.playback != null) return fail("Invalid upload.");
  const resend = input.resend;
  if (typeof resend !== "object" || resend === null || typeof resend.original !== "boolean" || typeof resend.copy !== "boolean")
    return fail("Invalid upload.");
  if (!(resend.original || resend.copy) || (resend.copy && !copy)) return fail("Invalid upload.");

  const track = await uploadableTrack(input.trackId);
  if (!track) return fail("Track not found.");
  const n = versionFromKey(input.key, track, check.ext);
  if (n === null) return fail("Invalid upload.");
  const next = await nextVersion(track.id);
  if (next === null) return fail("Couldn't start the upload. Try again.", true);
  if (n > next) return fail("Invalid upload.");
  const copyKey = copy ? playbackKeyFor(input.key, track)! : null;

  // A version that holds either key is saved: its objects must never be written again. The keys are validated above
  // (hex, digits, dashes, slashes and dots only), so quoting them in the filter is safe.
  const keys = copyKey ? [input.key, copyKey] : [input.key];
  const supabase = await createClient();
  const { data: holders, error } = await supabase
    .from("versions")
    .select("id")
    .eq("track_id", track.id)
    .or(keys.flatMap((k) => [`object_key.eq."${k}"`, `playback_object_key.eq."${k}"`]).join(","))
    .limit(1);
  if (error) {
    console.error("resignUpload: version lookup", error.code, error.message);
    return fail("Couldn't start the upload. Try again.", true);
  }
  if (holders.length > 0) return fail("This upload is already saved.");

  // A re-sign keeps its reservation live (ADR 0027): refused once the worker has it, so "Try again" starts over.
  const reserved = await reserveStorage(
    copyKey && input.playback ? [{ key: input.key, size: input.size }, { key: copyKey, size: input.playback.size }] : [{ key: input.key, size: input.size }],
    input.size,
  );
  if (!reserved.ok) return reserved;

  const sign = async (key: string, contentType: string, size: number, sha256: string): Promise<Resigned> =>
    (await statObject(key))
      ? { stored: true }
      : { ...(await presignUpload(key, contentType, size, sha256, { ifNoneMatch: true })), contentType };
  try {
    const [original, playback] = await Promise.all([
      resend.original ? sign(input.key, check.contentType, input.size, input.sha256) : undefined,
      resend.copy && copyKey && input.playback ? sign(copyKey, COPY_TYPE, input.playback.size, input.playback.sha256) : undefined,
    ]);
    return { ok: true, original, playback };
  } catch (e) {
    console.error("resignUpload:", e);
    return fail("Couldn't start the upload. Try again.", true);
  }
}

export async function finishUpload(input: {
  trackId: string;
  key: string;
  filename: string;
  size: number;
  /** Measured by the browser from the local file (ADR 0010). Optional: absent if it couldn't scan. */
  waveform?: unknown;
  /** The SHA-256 the upload URL was signed with (#170). Compared with storage's own; storage's is what's saved. */
  sha256: string;
  /** An AIFF's playback copy (#305): its key from createUploadUrl, size, SHA-256 and the browser's checks. */
  playback?: CopyFinish;
  /** Read from the file's header by the browser (#505, ADR 0010 "File info"). Optional; each bad field is dropped. */
  fileInfo?: unknown;
  /**
   * "The file to deliver instead of vM" (#585): the approved version this upload stands in for, asked before the upload.
   * Saved with the version, so it never becomes current (`versions_make_current`); the foreign key keeps it on this track.
   */
  deliversFor?: string;
}): Promise<Result<object>> {
  const check = checkUpload({ name: input?.filename, size: input?.size });
  if (!check.ok) return fail(check.error);
  const deliversFor = input.deliversFor ?? null;
  if (deliversFor !== null && (typeof deliversFor !== "string" || !isUuid(deliversFor))) return fail("Invalid upload.");
  const copy = needsPlaybackCopy(check.contentType) ? input.playback : null;
  if (needsPlaybackCopy(check.contentType) ? !isCopyFinish(copy) : input.playback != null) return fail("Invalid upload.");

  const track = await uploadableTrack(input.trackId);
  if (!track) return fail("Track not found.");

  // Only accept keys we could have issued for this track (no registering arbitrary objects), and only
  // the track's next number or an earlier one (a retried finish, or a lost race: both handled below).
  const n = versionFromKey(input.key, track, check.ext);
  if (n === null) return fail("Invalid upload.");
  const next = await nextVersion(track.id);
  if (next === null) return fail("Couldn't save the upload. Try again.", true);
  if (n > next) return fail("Invalid upload.");
  // The copy's key is the original's with .play.flac: issued together, never another object.
  if (copy && copy.key !== playbackKeyFor(input.key, track)) return fail("Invalid upload.");

  // The database must never point at a missing or different file.
  let stored;
  let storedCopy = null;
  try {
    [stored, storedCopy] = await Promise.all([statObject(input.key), copy ? statObject(copy.key) : null]);
  } catch (e) {
    console.error("finishUpload: stat failed", e);
    return fail("Couldn't confirm the upload. Try again.", true);
  }
  if (!stored) return failRestart("The upload didn't reach storage. Try again.");
  // Storage computed this hash from the bytes it received and refused a PUT whose bytes didn't match the signed one,
  // so it, not the browser, is what the approval record quotes (#170). No checksum means the object didn't come
  // through a checksummed URL.
  if (stored.size !== input.size || stored.contentType !== check.contentType || !stored.sha256 || stored.sha256 !== input.sha256) {
    console.error("finishUpload: mismatch", { key: input.key, stored, expectedSize: input.size });
    return failRestart("The uploaded file doesn't match. Choose the file again.");
  }
  if (copy) {
    if (!storedCopy) return failRestart("The upload didn't reach storage. Try again.");
    if (storedCopy.size !== copy.size || storedCopy.contentType !== COPY_TYPE || !storedCopy.sha256 || storedCopy.sha256 !== copy.sha256) {
      console.error("finishUpload: playback copy mismatch", { key: copy.key, storedCopy, expectedSize: copy.size });
      return failRestart("The uploaded file doesn't match. Choose the file again.");
    }
  }

  // Cosmetic and engineer-supplied: invalid values are dropped (no waveform), not a failed upload.
  const waveform = input.waveform == null ? null : checkWaveform(input.waveform);
  if (input.waveform != null && !waveform) console.warn("finishUpload: ignoring an invalid waveform", { key: input.key });

  // Like the waveform, the engineer's browser's word: kept field by field within the CHECKs' bounds (#505).
  const info = checkFileInfo(input.fileInfo, check.contentType);

  const supabase = await createClient();
  // A render stands in for the version the question named: the track's current version, approved, when the page asked
  // (#585). If the track changed since (the approval withdrawn, a new mix made current, a colleague's upload), don't save
  // it as a render of a version that no longer is both: the engineer asks again with fresh data. Read as the page reads
  // it (project_review_status, renderAsk). Skipped for a retried finish whose version is already saved.
  if (deliversFor && !(await savedKey(track.id, input.key))) {
    const { data: rows, error: statusError } = await supabase.rpc("project_review_status", { p_project_id: track.project_id });
    if (statusError) {
      console.error("finishUpload: review status", statusError.code, statusError.message);
      return fail("Couldn't save the upload. Try again.", true);
    }
    const row = (rows as ReviewStatusRow[]).find((r) => r.track_id === track.id);
    if (renderAsk(row)?.versionId !== deliversFor) return fail(STALE_RENDER);
  }
  const { error } = await supabase.from("versions").insert({
    track_id: track.id,
    version_number: n,
    object_key: input.key,
    original_filename: input.filename.slice(0, 255),
    name: versionNameFromFile(input.filename, n),
    mime_type: check.contentType,
    size_bytes: input.size,
    duration_ms: waveform?.durationMs ?? null,
    peaks: waveform?.peaks ?? null,
    loudness: waveform?.loudness ?? null,
    integrated_lufs: waveform?.integratedLufs ?? null,
    sample_peak_dbfs: waveform?.samplePeakDbfs ?? null,
    short_term_max_lufs: waveform?.shortTermMaxLufs ?? null,
    loudness_range_lu: waveform?.loudnessRangeLu ?? null,
    true_peak_dbtp: waveform?.truePeakDbtp ?? null,
    dr: waveform?.dr ?? null,
    sha256: stored.sha256,
    delivers_for_version_id: deliversFor,
    sample_rate: info.sampleRate ?? null,
    channels: info.channels ?? null,
    bit_rate_kbps: info.bitRateKbps ?? null,
    // A lossless file's own depth (#505); an AIFF's copy below states it too, and the copy's is what's kept.
    source_sample_format: info.sampleFormat ?? null,
    source_bits: info.bits ?? null,
    // ADR 0021: storage's checksum for the copy; the PCM MD5 and kind are the engineer's browser's word, as the peaks are.
    ...(copy && storedCopy?.sha256
      ? {
          playback_object_key: copy.key,
          playback_size_bytes: copy.size,
          playback_sha256: storedCopy.sha256,
          pcm_md5: copy.pcmMd5,
          playback_kind: copy.kind,
          playback_clipped_samples: copy.clippedSamples,
          source_sample_format: copy.source.format,
          source_bits: copy.source.bits,
        }
      : {}),
  });

  if (error?.code === "23505" || error?.code === UPLOAD_EXPIRED) {
    // Either this exact upload is already saved (the first finish succeeded but its response was lost
    // and the user retried: the goal is met), or another upload took this number first (or it was deleted since).
    const { data: saved, error: lookupError } = await supabase
      .from("versions")
      .select("id")
      .eq("track_id", track.id)
      .eq("object_key", input.key)
      .maybeSingle();
    if (lookupError) {
      // Unknown whether this key is saved: retry the finish with the same key, never a fresh upload.
      console.error("finishUpload: lookup after conflict", lookupError.code, lookupError.message);
      return fail("Couldn't save the upload. Try again.", true);
    }
    if (saved) return { ok: true };
    // The reservation is gone (the worker took the abandoned upload, ADR 0027): start over under a new key.
    if (error.code === UPLOAD_EXPIRED) return failRestart("This upload took too long and has expired. Try again.");
    // Lost the race. "Try again" starts over with a fresh number; this object is an orphan
    // (cleanup: Later list), like any abandoned upload.
    return failRestart(`Another version of this track was saved as v${n} at the same time. Try again to upload this one as the next version.`);
  }
  // The version it was to stand in for is no longer this track's (deleted meanwhile): nothing a retry can fix.
  if (error?.code === "23503" && deliversFor) return fail("The version this file was to replace was deleted, so it wasn't saved.");
  if (error) {
    console.error("finishUpload:", error.code, error.message);
    return fail("Couldn't save the upload. Try again.", true);
  }
  // The version's preview job was queued with it (ADR 0026, point 6): poke the worker route after the response, so the
  // preview is usually ready seconds after the upload. Never run the worker here: a Server Action runs in the calling
  // page's function, without the route's 800 s or its ffmpeg. If the poke or the run fails, pg_cron's poke picks it up.
  after(() => pokeAudioWorker("upload"));
  return { ok: true };
}

/**
 * The engineer cancelled an upload (or replaced a failed one with another file): its keys stop counting against the
 * studio at once (cancel_upload; RG 2026-12-08), and the audio worker deletes whatever reached storage once the PUT URLs
 * have expired. Keys outside the caller's studio are refused by the database. Best effort: the 2-hour check still
 * catches an upload whose cancel never arrived.
 */
export async function cancelUpload(input: { keys: string[] }): Promise<Result<object>> {
  const keys = input?.keys;
  if (!Array.isArray(keys) || keys.length === 0 || keys.length > 2 || !keys.every((k) => typeof k === "string" && k.length <= 300)) {
    return fail("Invalid upload.");
  }
  await getCurrentWorkspace(); // authenticates (redirects if signed out)
  const { error } = await (await createClient()).rpc("cancel_upload", { p_keys: keys });
  if (error) {
    console.error("cancel_upload:", error.code, error.message);
    return fail("Couldn't cancel the upload.");
  }
  return { ok: true };
}

/**
 * The early check before any hashing (ADR 0027 point 7): whether `size` bytes fit in the caller's studio. A friendly
 * refusal only; reserve_storage decides when the upload starts. `{ ok: true }` when the usage can't be read.
 */
export async function checkStorageRoom(input: { size: number }): Promise<Result<object>> {
  if (!Number.isSafeInteger(input?.size) || input.size <= 0) return fail("Invalid upload.");
  const workspace = await getCurrentWorkspace(); // authenticates (redirects if signed out)
  const refusal = await earlyStorageRefusal(workspace.id, input.size);
  return refusal ? fail(refusal) : { ok: true };
}
