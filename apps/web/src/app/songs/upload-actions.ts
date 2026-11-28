"use server";

import { randomUUID } from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import { getCurrentWorkspace } from "@/lib/workspace";
import { checkUpload } from "@/lib/upload-rules";
import { presignUpload, statObject } from "@/lib/r2";
import { checkWaveform } from "@/lib/waveform-rules";
import { isSha256Hex } from "@/lib/sha256";
import { versionFromKey, versionKeyPrefix, versionNameFromFile } from "@/lib/version-rules";

// Uploading a mix to a song: its first version (new-project and Add track forms) or v2, v3… (project page, #113, #246).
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
 * A song the current user may upload to: visible through RLS AND in the user's own workspace.
 * Read access alone isn't enough: share-link clients can read songs (ADR 0005).
 */
async function uploadableSong(songId: unknown) {
  if (typeof songId !== "string") return null;
  const workspace = await getCurrentWorkspace(); // authenticates (redirects if signed out)
  const supabase = await createClient();
  const { data } = await supabase.from("songs").select("id, workspace_id").eq("id", songId).maybeSingle();
  return data && data.workspace_id === workspace.id ? data : null;
}

/**
 * The number this song's next version gets: its counter (#138), read from the database. Numbers are never reused, so a
 * deleted top version's number isn't handed out again; the insert trigger refuses any other number (23505).
 */
async function nextVersion(songId: string): Promise<number | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("songs").select("next_version_number").eq("id", songId).maybeSingle();
  if (error || !data) {
    if (error) console.error("nextVersion:", error.code, error.message);
    return null;
  }
  return data.next_version_number;
}

export async function createUploadUrl(input: {
  songId: string;
  filename: string;
  size: number;
  /** The file's SHA-256, hashed by the browser before the upload (#170). Signed into the URL: storage checks it. */
  sha256: string;
}): Promise<Result<{ url: string; key: string; contentType: string; checksum: string; versionNumber: number }>> {
  const check = checkUpload({ name: input?.filename, size: input?.size });
  if (!check.ok) return fail(check.error);
  if (!isSha256Hex(input.sha256)) return fail("Invalid upload.");

  const song = await uploadableSong(input.songId);
  if (!song) return fail("Song not found.");

  // The number is claimed here, in the key, and confirmed when the upload finishes (the insert trigger takes the
  // song's counter and refuses any other number, deciding between two uploads that claimed the same one).
  const n = await nextVersion(song.id);
  if (n === null) return fail("Couldn't start the upload. Try again.", true);

  const key = `${versionKeyPrefix(song, n)}${randomUUID()}.${check.ext}`;
  try {
    const { url, checksum } = await presignUpload(key, check.contentType, input.size, input.sha256);
    return { ok: true, url, key, contentType: check.contentType, checksum, versionNumber: n };
  } catch (e) {
    console.error("createUploadUrl:", e);
    return fail("Couldn't start the upload. Try again.", true);
  }
}

export async function finishUpload(input: {
  songId: string;
  key: string;
  filename: string;
  size: number;
  /** Measured by the browser from the local file (ADR 0010). Optional: absent if it couldn't scan. */
  waveform?: unknown;
  /** The SHA-256 the upload URL was signed with (#170). Compared with storage's own; storage's is what's saved. */
  sha256: string;
}): Promise<Result<object>> {
  const check = checkUpload({ name: input?.filename, size: input?.size });
  if (!check.ok) return fail(check.error);

  const song = await uploadableSong(input.songId);
  if (!song) return fail("Song not found.");

  // Only accept keys we could have issued for this song (no registering arbitrary objects), and only
  // the song's next number or an earlier one (a retried finish, or a lost race: both handled below).
  const n = versionFromKey(input.key, song, check.ext);
  if (n === null) return fail("Invalid upload.");
  const next = await nextVersion(song.id);
  if (next === null) return fail("Couldn't save the upload. Try again.", true);
  if (n > next) return fail("Invalid upload.");

  // The database must never point at a missing or different file.
  let stored;
  try {
    stored = await statObject(input.key);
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

  // Cosmetic and engineer-supplied: invalid values are dropped (no waveform), not a failed upload.
  const waveform = input.waveform == null ? null : checkWaveform(input.waveform);
  if (input.waveform != null && !waveform) console.warn("finishUpload: ignoring an invalid waveform", { key: input.key });

  const supabase = await createClient();
  const { error } = await supabase.from("mix_versions").insert({
    song_id: song.id,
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
    sha256: stored.sha256,
  });

  if (error?.code === "23505") {
    // Either this exact upload is already saved (the first finish succeeded but its response was lost
    // and the user retried: the goal is met), or another upload took this number first (or it was deleted since).
    const { data: saved, error: lookupError } = await supabase
      .from("mix_versions")
      .select("id")
      .eq("song_id", song.id)
      .eq("object_key", input.key)
      .maybeSingle();
    if (lookupError) {
      // Unknown whether this key is saved: retry the finish with the same key, never a fresh upload.
      console.error("finishUpload: lookup after conflict", lookupError.code, lookupError.message);
      return fail("Couldn't save the upload. Try again.", true);
    }
    if (saved) return { ok: true };
    // Lost the race. "Try again" starts over with a fresh number; this object is an orphan
    // (cleanup: Later list), like any abandoned upload.
    return failRestart(`Another version of this song was saved as v${n} at the same time. Try again to upload this one as the next version.`);
  }
  if (error) {
    console.error("finishUpload:", error.code, error.message);
    return fail("Couldn't save the upload. Try again.", true);
  }
  return { ok: true };
}
