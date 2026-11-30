import "client-only";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ACCEPT_ATTR, checkUpload, formatBytes, FORMATS_TEXT, MAX_UPLOAD_BYTES } from "@/lib/upload-rules";
import { blobReader, checkAudioContent } from "@/lib/audio-content";
import { scanAudio } from "@/lib/scan-audio";
import { hashFile } from "@/lib/hash-file";
import type { Waveform } from "@/lib/waveform-rules";
import { Field, cx } from "@/components/ui";
import { createUploadUrl, finishUpload } from "@/app/songs/upload-actions";

// Uploading a mix to a song, shared by the new-project and Add track forms (v1) and the project page's track actions (v2, v3…, #113, #246).
// Flow: ADR 0003 (hash → create URL → PUT straight to storage → finish). Waveform scan: ADR 0010.
// SHA-256 (#170): hashed BEFORE the upload, because it is signed into the upload URL and storage checks the bytes
// against it, so the hash the approval record quotes is storage's, not just the browser's word (ADR 0020).

export type UploadPhase =
  | { name: "idle" }
  | { name: "saving" }
  | { name: "preparing" }
  | { name: "uploading"; loaded: number; total: number }
  | { name: "finishing" }
  | { name: "error"; message: string; retryable: boolean };

export type Failure = { ok: false; error: string; retryable: boolean; restart?: boolean };

/** How long "Finishing…" waits for the waveform scan after the upload itself is done. */
const SCAN_GRACE_MS = 10_000;

/** Server Actions can throw (network drop, server error) as well as return errors. */
export async function callAction<T extends { ok: boolean }>(action: () => Promise<T>): Promise<T | Failure> {
  try {
    return await action();
  } catch (e) {
    console.warn("server action failed", e);
    return { ok: false, error: "Couldn't reach the server. Check your connection and try again.", retryable: true };
  }
}

/** PUT the file straight to storage with XHR (fetch can't report upload progress). */
function putWithProgress(
  url: string,
  file: File,
  contentType: string,
  /** Storage's base64 SHA-256 from createUploadUrl: a signed header, so it must be sent exactly (#170). */
  checksum: string,
  onProgress: (loaded: number) => void,
  onXhr: (xhr: XMLHttpRequest) => void,
) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    onXhr(xhr);
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", contentType);
    xhr.setRequestHeader("x-amz-checksum-sha256", checksum);
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`HTTP ${xhr.status}`)));
    xhr.onerror = () => reject(new Error("network error"));
    xhr.onabort = () => reject(new Error("aborted"));
    xhr.send(file);
  });
}

export const isBusy = (phase: UploadPhase) =>
  phase.name === "saving" || phase.name === "preparing" || phase.name === "uploading" || phase.name === "finishing";

export type MixUploader = { upload: (songId: string, f: File) => Promise<boolean>; abort: () => void };

/**
 * One upload slot's logic, without React state: `setPhase` reports progress, `alive` says whether its owner is still
 * there (false stops it quietly), `onRestart` runs when the next try must be a fresh upload (e.g. another upload took
 * this version number). `upload(songId, file)` resolves true once the mix is saved; on failure the phase says why and
 * whether "Try again" (calling `upload` again) can help. Used by `useMixUpload` and by the project page's per-track
 * uploads, which outlive the rows that show them (#246).
 */
export function createMixUploader({
  setPhase,
  alive,
  onRestart,
}: {
  setPhase: (p: UploadPhase) => void;
  alive: () => boolean;
  onRestart?: () => void;
}): MixUploader {
  let xhr: XMLHttpRequest | null = null;
  // The waveform scan runs alongside the upload, once per file (a retry reuses it). ADR 0010. The hash starts with
  // it but the upload waits for it (#170): hashing 300 MB took ~4 s in Chromium.
  let scanned: { file: File; result: Promise<Waveform | null>; sha256: Promise<string | null> } | null = null;
  // A file that reached storage but whose finish failed: a retry finishes the same key instead of
  // uploading again (a lost finish response must not save the mix twice, as v2 and v3).
  let putDone: { file: File; songId: string; key: string } | null = null;
  const report = (p: UploadPhase) => alive() && setPhase(p);
  const fail = (f: Failure) => {
    report({ name: "error", message: f.error, retryable: f.retryable });
    return false;
  };

  async function upload(songId: string, f: File): Promise<boolean> {
    if (scanned?.file !== f) scanned = { file: f, result: scanAudio(f), sha256: hashFile(f) };
    const { result: scan, sha256: hash } = scanned;
    report({ name: "preparing" });
    const sha256 = await hash;
    if (!alive()) return false;
    if (!sha256) {
      scanned = null; // a retry reads the file again
      return fail({ ok: false, error: "Couldn't read the file. Choose it again, or try again.", retryable: true });
    }
    let key: string;
    const prior = putDone;
    if (prior && prior.file === f && prior.songId === songId) key = prior.key;
    else {
      putDone = null;
      const target = await callAction(() => createUploadUrl({ songId, filename: f.name, size: f.size, sha256 }));
      if (!target.ok) return fail(target);

      report({ name: "uploading", loaded: 0, total: f.size });
      try {
        await putWithProgress(
          target.url,
          f,
          target.contentType,
          target.checksum,
          (loaded) => report({ name: "uploading", loaded, total: f.size }),
          (x) => (xhr = x),
        );
      } catch (e) {
        if (!alive()) return false; // navigated away: aborted on purpose
        console.warn("upload failed", e);
        return fail({ ok: false, error: "The upload failed. Check your connection.", retryable: true });
      } finally {
        xhr = null;
      }
      key = target.key;
      putDone = { file: f, songId, key };
    }

    report({ name: "finishing" });
    // Never rejects, and is usually done long before the upload. If it isn't within SCAN_GRACE_MS (a
    // slow machine, or a decoder that never settles), finish without a waveform rather than hang.
    const waveform = await Promise.race([scan, new Promise<null>((r) => setTimeout(() => r(null), SCAN_GRACE_MS))]);
    if (!alive()) return false;
    const done = await callAction(() =>
      finishUpload({ songId, key, filename: f.name, size: f.size, waveform: waveform ?? undefined, sha256 }),
    );
    if (!done.ok) {
      if (done.restart || !done.retryable) putDone = null;
      if (done.restart && alive()) onRestart?.();
      return fail(done);
    }
    putDone = null;
    return alive();
  }

  return { upload, abort: () => xhr?.abort() };
}

/** Warn before closing or reloading the tab while `busy`. */
export function useUnloadWarning(busy: boolean) {
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);
}

/** Upload state for one form (see `createMixUploader`). Leaving the form (in-app navigation) cancels its upload. */
export function useMixUpload({ onRestart }: { onRestart?: () => void } = {}) {
  const [phase, setPhase] = useState<UploadPhase>({ name: "idle" });
  const mounted = useRef(true);
  const restart = useRef(onRestart);
  const uploader = useRef<MixUploader | null>(null);
  useEffect(() => {
    restart.current = onRestart;
  });
  const busy = isBusy(phase);
  useUnloadWarning(busy);

  useEffect(() => {
    mounted.current = true;
    const u = createMixUploader({ setPhase, alive: () => mounted.current, onRestart: () => restart.current?.() });
    uploader.current = u;
    return () => {
      mounted.current = false;
      u.abort();
    };
  }, []);

  const fail = (f: Failure) => {
    if (mounted.current) setPhase({ name: "error", message: f.error, retryable: f.retryable });
    return false;
  };

  const upload = (songId: string, f: File) => uploader.current?.upload(songId, f) ?? Promise.resolve(false);
  return { phase, setPhase, busy, fail, upload };
}

/**
 * The mix file picker. `onPick` gets the chosen file once it passes the upload rules (null otherwise),
 * plus the rule's error for an unacceptable file.
 */
/**
 * The picked file's error, or null if it can be uploaded: the shared upload rules (name and size), then whether its
 * first bytes match its extension (and an M4A holds AAC, #24). A file the browser can't read passes here: the upload's
 * own read (the hash) reports it.
 */
export async function checkPickedFile(f: File): Promise<string | null> {
  const check = checkUpload(f);
  if (!check.ok) return check.error;
  try {
    const content = await checkAudioContent(check.ext, blobReader(f));
    return content.ok ? null : content.error;
  } catch (e) {
    console.warn("couldn't check the file's content", e);
    return null;
  }
}

export function MixFileField({
  id = "file",
  label = "Mix",
  required = true,
  error,
  picked,
  onPick,
}: {
  id?: string;
  label?: ReactNode;
  required?: boolean;
  error: string | null;
  picked: { name: string; size: number } | null;
  onPick: (file: File | null, error: string | null) => void;
}) {
  return (
    <Field label={label} htmlFor={id} error={error}>
      <div
        className={cx(
          "flex flex-col gap-2 rounded-card border border-dashed p-4",
          error ? "border-danger-line bg-danger-surface" : picked ? "border-line-active bg-surface" : "border-line-strong",
        )}
      >
        <input
          id={id}
          name="file"
          type="file"
          required={required}
          accept={ACCEPT_ATTR}
          aria-describedby={`${id}-hint`}
          onChange={async (e) => {
            const input = e.currentTarget;
            const f = input.files?.[0] ?? null;
            // Forget the earlier pick first: submitting while this one is checked must not upload the old file.
            onPick(null, null);
            if (!f) return;
            const error = await checkPickedFile(f);
            if (input.files?.[0] !== f) return; // another file was picked meanwhile
            onPick(error ? null : f, error);
          }}
          className="text-sm text-muted file:mr-3 file:cursor-pointer file:rounded-control file:border-0 file:h-control file:bg-surface-raised file:px-4 file:text-sm file:font-medium file:text-foreground file:ring-1 file:ring-line-strong file:ring-inset hover:file:ring-line-active"
        />
        <p id={`${id}-hint`} className="text-xs text-subtle">
          {picked ? `Ready to upload: ${picked.name} (${formatBytes(picked.size)})` : `${FORMATS_TEXT}, up to ${MAX_UPLOAD_BYTES / 1024 / 1024} MB`}
        </p>
      </div>
    </Field>
  );
}

/** "Preparing…" while the file is hashed, the progress bar while uploading, and "Finishing…" while the server confirms it. */
export function UploadStatus({ phase }: { phase: UploadPhase }) {
  if (phase.name === "preparing") return <p className="text-sm text-muted">Preparing the upload…</p>;
  if (phase.name === "finishing") return <p className="text-sm text-muted">Finishing…</p>;
  if (phase.name !== "uploading") return null;
  return (
    <div className="flex flex-col gap-1">
      <progress
        aria-label="Upload progress"
        value={phase.loaded}
        max={phase.total}
        className="h-1.5 w-full appearance-none overflow-hidden rounded-marker bg-line [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-line [&::-webkit-progress-value]:bg-primary"
      />
      <p className="text-sm text-muted">
        Uploading… {formatBytes(phase.loaded)} of {formatBytes(phase.total)} (
        {Math.floor((phase.loaded / phase.total) * 100)}%)
      </p>
    </div>
  );
}
