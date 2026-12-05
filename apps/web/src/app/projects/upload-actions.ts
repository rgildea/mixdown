"use server";

import { randomUUID } from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import { getCurrentWorkspace } from "@/lib/workspace";
import { checkUpload, MAX_COPY_BYTES, needsPlaybackCopy } from "@/lib/upload-rules";
import { presignUpload, statObject } from "@/lib/r2";
import { checkWaveform } from "@/lib/waveform-rules";
import { checkFileInfo } from "@/lib/file-info-rules";
import { isSha256Hex } from "@/lib/sha256";
import { isMd5Hex } from "@/lib/md5";
import { isPreview } from "@/lib/pcm-format";
import { isPreviewCodec, playbackKeyFor, PREVIEW_TYPE, previewKeyFor, versionFromKey, versionKeyPrefix, versionNameFromFile, type PreviewCodec } from "@/lib/version-rules";
import { isUuid } from "@/lib/comment-rules";
import { MAX_PREVIEW_BYTES } from "@/lib/preview-copy";

// Uploading a mix to a track: its first version (new-project and Add track forms) or v2, v3… (project page, #113, #246).
// An AIFF also uploads its FLAC playback copy, made in the browser (ADR 0021, #305): one more presigned PUT beside the
// original's, and one finishUpload that checks both objects and saves them in one row.
// Every version then gets its lossy preview copy (ADR 0025, #455, mockup B): after it's saved, the browser encodes it
// and sends it with createPreviewUrl and finishPreview, which add it to the saved row.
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

/**
 * A track the current user may upload to: visible through RLS AND in the user's own workspace.
 * Read access alone isn't enough: share-link clients can read tracks (ADR 0005).
 */
async function uploadableTrack(trackId: unknown) {
  if (typeof trackId !== "string") return null;
  const workspace = await getCurrentWorkspace(); // authenticates (redirects if signed out)
  const supabase = await createClient();
  const { data } = await supabase.from("tracks").select("id, workspace_id").eq("id", trackId).maybeSingle();
  return data && data.workspace_id === workspace.id ? data : null;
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
  try {
    const { url, checksum } = await presignUpload(key, check.contentType, input.size, input.sha256);
    let playback;
    if (copy && input.playback) {
      const copyKey = playbackKeyFor(key, track)!;
      const signed = await presignUpload(copyKey, COPY_TYPE, input.playback.size, input.playback.sha256);
      playback = { url: signed.url, key: copyKey, contentType: COPY_TYPE, checksum: signed.checksum };
    }
    return { ok: true, url, key, contentType: check.contentType, checksum, versionNumber: n, playback };
  } catch (e) {
    console.error("createUploadUrl:", e);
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
}): Promise<Result<{ versionId: string }>> {
  const check = checkUpload({ name: input?.filename, size: input?.size });
  if (!check.ok) return fail(check.error);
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
  const { data: inserted, error } = await supabase.from("versions").insert({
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
  }).select("id").single();

  if (error?.code === "23505") {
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
    if (saved) return { ok: true, versionId: saved.id };
    // Lost the race. "Try again" starts over with a fresh number; this object is an orphan
    // (cleanup: Later list), like any abandoned upload.
    return failRestart(`Another version of this track was saved as v${n} at the same time. Try again to upload this one as the next version.`);
  }
  if (error) {
    console.error("finishUpload:", error.code, error.message);
    return fail("Couldn't save the upload. Try again.", true);
  }
  return { ok: true, versionId: inserted.id };
}

// ---------- The preview copy (ADR 0025, #455) ----------

/** A preview copy as the browser made it: its codec, size and SHA-256. */
type PreviewFile = { versionId: string; codec: PreviewCodec; size: number; sha256: string };
const isPreviewFile = (p: unknown): p is PreviewFile =>
  typeof p === "object" && p !== null &&
  typeof (p as PreviewFile).versionId === "string" && isUuid((p as PreviewFile).versionId) &&
  isPreviewCodec((p as PreviewFile).codec) &&
  Number.isSafeInteger((p as PreviewFile).size) && (p as PreviewFile).size > 0 && (p as PreviewFile).size <= MAX_PREVIEW_BYTES &&
  isSha256Hex((p as PreviewFile).sha256);

/**
 * A version the current user may add a preview copy to: visible through RLS, in the user's own workspace (a client
 * can read versions too), with its copy's key. `saved`: the copy it already has, if any.
 */
async function previewTarget(p: PreviewFile) {
  const workspace = await getCurrentWorkspace(); // authenticates (redirects if signed out)
  const supabase = await createClient();
  const { data } = await supabase
    .from("versions")
    .select("id, object_key, preview_object_key, preview_sha256, tracks!versions_track_id_fkey (id, workspace_id)")
    .eq("id", p.versionId)
    .maybeSingle();
  const track = data?.tracks;
  if (!data || !track || track.workspace_id !== workspace.id) return null;
  const key = previewKeyFor(data.object_key, track, p.codec);
  return key ? { key, saved: data.preview_object_key ? { key: data.preview_object_key, sha256: data.preview_sha256 } : null } : null;
}

const NO_VERSION = "This version is gone, or isn't yours to change.";

/** A signed PUT for a version's preview copy, beside its original (`….preview.m4a` / `.mp3`). */
export async function createPreviewUrl(
  input: PreviewFile,
): Promise<Result<{ url: string; contentType: string; checksum: string } | { saved: true }>> {
  if (!isPreviewFile(input)) return fail("Invalid upload.");
  const target = await previewTarget(input);
  if (!target) return fail(NO_VERSION);
  // Another tab (or Make it now on another device) got there first: nothing to send.
  if (target.saved) return { ok: true, saved: true };
  try {
    const { url, checksum } = await presignUpload(target.key, PREVIEW_TYPE[input.codec], input.size, input.sha256);
    return { ok: true, url, contentType: PREVIEW_TYPE[input.codec], checksum };
  } catch (e) {
    console.error("createPreviewUrl:", e);
    return fail("Couldn't start the upload. Try again.", true);
  }
}

/** Checks the uploaded copy in storage and adds it to its version (members may update only these columns). */
export async function finishPreview(input: PreviewFile): Promise<Result<object>> {
  if (!isPreviewFile(input)) return fail("Invalid upload.");
  const target = await previewTarget(input);
  if (!target) return fail(NO_VERSION);
  if (target.saved) return { ok: true }; // it has its copy already (set once, MX409)
  let stored;
  try {
    stored = await statObject(target.key);
  } catch (e) {
    console.error("finishPreview: stat failed", e);
    return fail("Couldn't confirm the upload. Try again.", true);
  }
  if (!stored) return fail("The preview copy didn't reach storage. Try again.", true);
  if (stored.size !== input.size || stored.contentType !== PREVIEW_TYPE[input.codec] || !stored.sha256 || stored.sha256 !== input.sha256) {
    console.error("finishPreview: mismatch", { key: target.key, stored, expectedSize: input.size });
    return fail("The preview copy doesn't match what was uploaded. Try again.", true);
  }
  const supabase = await createClient();
  const { error } = await supabase
    .from("versions")
    .update({ preview_object_key: target.key, preview_size_bytes: input.size, preview_sha256: stored.sha256, preview_codec: input.codec })
    .eq("id", input.versionId);
  // MX409: saved meanwhile by another tab; it has its copy, which is all this was for.
  if (error && error.code !== "MX409") {
    console.error("finishPreview:", error.code, error.message);
    return fail("Couldn't save the preview copy. Try again.", true);
  }
  return { ok: true };
}
