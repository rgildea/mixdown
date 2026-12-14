import "client-only";
import { useEffect, useState, type ReactNode } from "react";
import { ACCEPT_ATTR, checkUpload, formatBytes, FORMATS_TEXT, MAX_UPLOAD_BYTES, needsPlaybackCopy } from "@/lib/upload-rules";
import { blobReader, checkAudioContent, previewNote } from "@/lib/audio-content";
import { startPlaybackCopy, type CopyResult } from "@/lib/playback-copy-client";
import { scanAudio } from "@/lib/scan-audio";
import { readHeaderInfo, type HeaderInfo } from "@/lib/file-info";
import { averageKbps } from "@/lib/file-info-rules";
import { hashFile } from "@/lib/hash-file";
import { putFailure, RETRY_DELAYS_MS, retryDelay } from "@/lib/upload-retry-rules";
import { LEAVE_UPLOADS_MESSAGE, leavesUploads } from "@/lib/drop-rules";
import type { Waveform } from "@/lib/waveform-rules";
import { Field, cx } from "@/components/ui";
import { cancelUpload, checkStorageRoom, createUploadUrl, finishUpload, resignUpload, type Resigned } from "@/app/projects/upload-actions";

// Uploading a mix to a track, shared by the new-project and Add track forms (v1) and the project page's track actions (v2, v3…, #113, #246).
// Flow: ADR 0003 (hash → create URL → PUT straight to storage → finish). Waveform scan: ADR 0010.
// SHA-256 (#170): hashed BEFORE the upload, because it is signed into the upload URL and storage checks the bytes
// against it, so the hash the approval record quotes is storage's, not just the browser's word (ADR 0020).
// AIFF (#305, ADR 0021): first a Worker makes the FLAC playback copy ("copying"), then the AIFF and its copy upload in
// parallel, each with its own presigned PUT, under one progress bar.

export type UploadPhase =
  | { name: "idle" }
  | { name: "saving" }
  | { name: "preparing" }
  /** Making an AIFF's playback copy (#305): 0…1, and the time left once it's worth saying. */
  | { name: "copying"; fraction: number; secondsLeft: number | null }
  /**
   * `withCopy`: an AIFF and its copy (the total is both); `clipped`: samples clipped in a 24-bit preview; `retry`: which
   * automatic retry this is (1 or 2) after the PUT failed on the network or with a 5xx (#21).
   */
  | { name: "uploading"; loaded: number; total: number; withCopy?: boolean; clipped?: number; retry?: number; timeLeft?: string | null }
  | { name: "finishing"; clipped?: number }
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

/** Why a PUT failed (`putFailure`, #21), or `aborted` when it was stopped on purpose. */
export class PutError extends Error {
  readonly kind: "retry" | "stored" | "refused" | "aborted";

  constructor(message: string, kind: PutError["kind"]) {
    super(message);
    this.kind = kind;
  }
}

/**
 * PUT the file straight to storage with XHR (fetch can't report upload progress). `ifNoneMatch` (a re-signed retry,
 * #21): the URL signs `If-None-Match: *`, so it must be sent, and storage answers 412 when the object is already there.
 */
export function putWithProgress(
  url: string,
  file: Blob,
  contentType: string,
  /** Storage's base64 SHA-256 from createUploadUrl: a signed header, so it must be sent exactly (#170). */
  checksum: string,
  onProgress: (loaded: number) => void,
  onXhr: (xhr: XMLHttpRequest) => void,
  ifNoneMatch = false,
) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    onXhr(xhr);
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", contentType);
    xhr.setRequestHeader("x-amz-checksum-sha256", checksum);
    if (ifNoneMatch) xhr.setRequestHeader("If-None-Match", "*");
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new PutError(`HTTP ${xhr.status}`, putFailure(xhr.status, ifNoneMatch)));
    xhr.onerror = () => reject(new PutError("network error", putFailure(0, ifNoneMatch)));
    xhr.onabort = () => reject(new PutError("aborted", "aborted"));
    xhr.send(file);
  });
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const isBusy = (phase: UploadPhase) =>
  phase.name === "saving" ||
  phase.name === "preparing" ||
  phase.name === "copying" ||
  phase.name === "uploading" ||
  phase.name === "finishing";

/** `deliversFor` (#585): the approved version this file is to be delivered instead of, asked before the upload. */
export type VersionUploader = { upload: (trackId: string, f: File, deliversFor?: string) => Promise<boolean>; abort: () => void };

/**
 * One upload slot's logic, without React state: `setPhase` reports progress, `alive` says whether its owner is still
 * there (false stops it quietly), `onRestart` runs when the next try must be a fresh upload (e.g. another upload took
 * this version number). `upload(trackId, file)` resolves true once the mix is saved; on failure the phase says why and
 * whether "Try again" (calling `upload` again) can help. Used by the upload queue (`TrackUploads`, every upload since
 * #351), whose per-track uploads outlive the rows that show them (#246).
 */
export function createVersionUploader({
  setPhase,
  alive,
  onRestart,
}: {
  setPhase: (p: UploadPhase) => void;
  alive: () => boolean;
  onRestart?: () => void;
}): VersionUploader {
  const xhrs = new Set<XMLHttpRequest>();
  /** Set by `abort()` (Cancel), so a PUT it stopped isn't retried by itself. */
  let aborted = false;
  // The waveform scan runs alongside the upload, once per file (a retry reuses it). ADR 0010. The hash starts with
  // it but the upload waits for it (#170): hashing 300 MB took ~4 s in Chromium. An AIFF's playback copy (#305) starts
  // with them too, and is also reused by a retry once made.
  let scanned: {
    file: File;
    result: Promise<Waveform | null>;
    /** The file's own format from its header (#505). Never rejects. */
    info: Promise<HeaderInfo>;
    sha256: Promise<string | null>;
    copy: { result: Promise<CopyResult>; cancel: () => void } | null;
  } | null = null;
  // A file that reached storage but whose finish failed: a retry finishes the same key instead of
  // uploading again (a lost finish response must not save the mix twice, as v2 and v3).
  let putDone: { file: File; trackId: string; key: string; copyKey: string | null } | null = null;
  // Keys signed and not yet saved: a cancel (or a new file in their place) frees their room at once (RG 2026-12-08).
  let signed: string[] = [];
  const release = () => {
    if (signed.length === 0) return;
    const keys = signed;
    signed = [];
    void cancelUpload({ keys }).catch(() => {}); // best effort: the worker's 2-hour check is the backstop
  };
  const report = (p: UploadPhase) => alive() && setPhase(p);
  const fail = (f: Failure) => {
    report({ name: "error", message: f.error, retryable: f.retryable });
    return false;
  };

  async function upload(trackId: string, f: File, deliversFor?: string): Promise<boolean> {
    aborted = false;
    // Room in the studio, before any hashing (ADR 0027 point 7). A retry of a file that reached storage needs none.
    if (!(putDone && putDone.file === f && putDone.trackId === trackId)) {
      const room = await callAction(() => checkStorageRoom({ size: f.size }));
      if (!alive() || aborted) return false;
      if (!room.ok) return fail(room);
    }
    const check = checkUpload(f);
    const aiff = check.ok && needsPlaybackCopy(check.contentType);
    const makeCopy = () =>
      startPlaybackCopy(f, (p) => report({ name: "copying", fraction: p.fraction, secondsLeft: p.secondsLeft }));
    if (scanned?.file !== f) {
      scanned?.copy?.cancel();
      scanned = {
        file: f,
        result: scanAudio(f),
        info: check.ok ? readHeaderInfo(check.ext, blobReader(f)) : Promise.resolve({}),
        sha256: hashFile(f),
        copy: aiff ? makeCopy() : null,
      };
    } else if (aiff && !scanned.copy) {
      scanned = { ...scanned, copy: makeCopy() }; // the last copy failed in a way Try again can fix
    }
    const { result: scan, info: headerInfo, sha256: hash, copy: copying } = scanned;
    if (copying) report({ name: "copying", fraction: 0, secondsLeft: null });
    const copy = copying ? await copying.result : null;
    if (!alive()) return false;
    if (copy && !copy.ok) {
      if (scanned?.file === f) scanned = { ...scanned, copy: null }; // a retry makes it again
      return fail({ ok: false, error: copy.error, retryable: copy.retryable });
    }
    const made = copy?.ok ? copy : null;
    report({ name: "preparing" });
    const sha256 = await hash;
    if (!alive()) return false;
    if (!sha256) {
      scanned = null; // a retry reads the file again
      return fail({ ok: false, error: "Couldn't read the file. Choose it again, or try again.", retryable: true });
    }
    let key: string;
    let copyKey: string | null = null;
    const prior = putDone;
    if (prior && prior.file === f && prior.trackId === trackId) ({ key, copyKey } = prior);
    else {
      putDone = null;
      release(); // a failed earlier attempt's keys: this upload starts over under new ones
      const target = await callAction(() =>
        createUploadUrl({
          trackId,
          filename: f.name,
          size: f.size,
          sha256,
          ...(made ? { playback: { size: made.size, sha256: made.sha256 } } : {}),
        }),
      );
      if (!target.ok) return fail(target);
      signed = [target.key, ...(target.playback ? [target.playback.key] : [])];
      if (!alive() || aborted) {
        release(); // cancelled while the URL was being signed: free it now, and don't start the PUT
        return false;
      }
      if (made && !target.playback) return fail({ ok: false, error: "Couldn't start the upload. Try again.", retryable: true });

      const total = f.size + (made?.size ?? 0);
      const loaded = [0, 0];
      let retry: number | undefined;
      const progress = () =>
        report({ name: "uploading", loaded: loaded[0] + loaded[1], total, withCopy: Boolean(made), clipped: made?.clipped, retry });
      // Each PUT that hasn't reached storage yet, with the URL to send it to. A retry re-signs only these (#21).
      type Put = { url: string; contentType: string; checksum: string; ifNoneMatch: boolean };
      const pending: { original: Put | null; copy: Put | null } = {
        original: { url: target.url, contentType: target.contentType, checksum: target.checksum, ifNoneMatch: false },
        copy:
          made && target.playback
            ? { url: target.playback.url, contentType: target.playback.contentType, checksum: target.playback.checksum, ifNoneMatch: false }
            : null,
      };
      const send = (which: "original" | "copy", i: number, blob: Blob) => {
        const put = pending[which];
        if (!put) return null;
        return putWithProgress(put.url, blob, put.contentType, put.checksum, (n) => {
          loaded[i] = n;
          progress();
        }, (x) => xhrs.add(x), put.ifNoneMatch).then(
          () => void (pending[which] = null),
          (e: unknown) => {
            if (e instanceof PutError && e.kind === "stored") return void (pending[which] = null); // arrived after all
            throw e;
          },
        );
      };
      progress();
      for (;;) {
        let failure: unknown = null;
        try {
          await Promise.all([send("original", 0, f), made ? send("copy", 1, made.blob) : null]);
        } catch (e) {
          failure = e;
          xhrs.forEach((x) => x.abort()); // one failed: stop the other too (a retry re-sends it if it didn't finish)
        } finally {
          xhrs.clear();
        }
        if (!failure) break;
        if (!alive() || aborted) return false; // navigated away or cancelled: aborted on purpose
        console.warn("upload failed", failure);
        const attempt = (retry ?? 0) + 1;
        const wait = retryDelay(attempt);
        if (!(failure instanceof PutError && failure.kind === "retry") || wait === null) {
          return fail({ ok: false, error: "The upload failed. Check your connection.", retryable: true });
        }
        // Retry by itself (#21, ADR 0003 step 3): the same keys, signed again only for the PUTs that didn't arrive.
        retry = attempt;
        if (pending.original) loaded[0] = 0;
        if (pending.copy) loaded[1] = 0;
        progress();
        await sleep(wait);
        if (!alive() || aborted) return false;
        const again = await callAction(() =>
          resignUpload({
            trackId,
            key: target.key,
            filename: f.name,
            size: f.size,
            sha256,
            ...(made ? { playback: { size: made.size, sha256: made.sha256 } } : {}),
            resend: { original: pending.original !== null, copy: pending.copy !== null },
          }),
        );
        if (!alive() || aborted) return false;
        if (!again.ok) return fail(again);
        const toPut = (r: Resigned | undefined): Put | null =>
          r && !("stored" in r) ? { url: r.url, contentType: r.contentType, checksum: r.checksum, ifNoneMatch: true } : null;
        if (pending.original) pending.original = toPut(again.original);
        if (pending.copy) pending.copy = toPut(again.playback);
        if (!pending.original) loaded[0] = f.size;
        if (!pending.copy && made) loaded[1] = made.size;
        progress();
      }
      key = target.key;
      copyKey = target.playback?.key ?? null;
      putDone = { file: f, trackId, key, copyKey };
    }

    report({ name: "finishing", clipped: made?.clipped });
    // Never rejects, and is usually done long before the upload. If it isn't within SCAN_GRACE_MS (a
    // slow machine, or a decoder that never settles), finish without a waveform rather than hang.
    const waveform = await Promise.race([scan, new Promise<null>((r) => setTimeout(() => r(null), SCAN_GRACE_MS))]);
    // A few small reads, long done; the bit rate needs the scan's length (#505).
    const { audioBytes, ...header } = await headerInfo;
    if (!alive()) return false;
    const done = await callAction(() =>
      finishUpload({
        trackId,
        key,
        filename: f.name,
        size: f.size,
        waveform: waveform ?? undefined,
        fileInfo: { ...header, bitRateKbps: averageKbps(audioBytes, waveform?.durationMs) },
        sha256,
        ...(deliversFor ? { deliversFor } : {}),
        ...(made && copyKey
          ? {
              playback: {
                key: copyKey,
                size: made.size,
                sha256: made.sha256,
                pcmMd5: made.md5,
                kind: made.kind,
                clippedSamples: made.clipped,
                source: made.source,
              },
            }
          : {}),
      }),
    );
    if (!done.ok) {
      if (done.restart || !done.retryable) putDone = null;
      if (done.restart && alive()) onRestart?.();
      return fail(done);
    }
    putDone = null;
    signed = []; // saved: the version holds them now
    if (scanned?.file === f) scanned = null; // saved: let go of the file's copy (it can be hundreds of MB)
    return alive();
  }

  return {
    upload,
    abort: () => {
      aborted = true;
      xhrs.forEach((x) => x.abort());
      release();
      if (scanned?.copy) {
        scanned.copy.cancel(); // its result never settles, so the next upload must make it again
        scanned = null;
      }
    },
  };
}

/**
 * Warn before closing or reloading the tab while `busy`, and before an in-app link click that would leave `keepWithin`
 * (a path, default the current page): a client-side navigation never fires `beforeunload`, but it unmounts the uploads
 * (#355), with `message`. The click is caught before Next's `Link` sees it; Back/Forward isn't caught (spike #339
 * covers keeping uploads running instead). Several busy holders on one page ask once per click.
 */
export function useUnloadWarning(busy: boolean, { keepWithin, message = LEAVE_UPLOADS_MESSAGE }: { keepWithin?: string; message?: string } = {}) {
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    const click = (e: MouseEvent) => {
      if (e.defaultPrevented || answered.has(e) || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
      if (!(a instanceof HTMLAnchorElement) || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      const to = new URL(a.href);
      if (to.origin !== location.origin) return; // a full page load: `beforeunload` asks
      if (!leavesUploads(to.pathname, keepWithin ?? location.pathname)) return;
      answered.add(e);
      if (window.confirm(message)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", click, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", click, true);
    };
  }, [busy, keepWithin, message]);
}

/** Clicks already asked about, so a second busy holder on the page doesn't ask again after OK. */
const answered = new WeakSet<Event>();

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

/** The line under "Ready to upload" for a file that plays as a 24-bit preview, else null. Never throws. */
export async function pickNote(f: File): Promise<string | null> {
  const check = checkUpload(f);
  if (!check.ok) return null;
  try {
    return await previewNote(check.ext, blobReader(f));
  } catch {
    return null;
  }
}

export function VersionFileField({
  id = "file",
  label = "Mix",
  required = true,
  error,
  picked,
  onPick,
  onPickMany,
  children,
}: {
  id?: string;
  label?: ReactNode;
  required?: boolean;
  error: string | null;
  picked: { name: string; size: number } | null;
  onPick: (file: File | null, error: string | null) => void;
  /** Takes several files at once (Add track, #329): they go here, unchecked, and `onPick` isn't called. */
  onPickMany?: (files: File[]) => void;
  /** Shown under the picked file, inside the box (Add track: the file's tags, #253). */
  children?: ReactNode;
}) {
  // A float or 32-bit AIFF plays as a 24-bit preview: said on pick, from its header (#305 mockup A).
  const [note, setNote] = useState<{ file: File; text: string } | null>(null);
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
          multiple={onPickMany !== undefined}
          aria-describedby={`${id}-hint`}
          onChange={async (e) => {
            const input = e.currentTarget;
            if (onPickMany && input.files && input.files.length > 1) {
              const files = Array.from(input.files);
              input.value = "";
              onPick(null, null);
              return onPickMany(files);
            }
            const f = input.files?.[0] ?? null;
            // Forget the earlier pick first: submitting while this one is checked must not upload the old file.
            onPick(null, null);
            if (!f) return;
            const error = await checkPickedFile(f);
            if (input.files?.[0] !== f) return; // another file was picked meanwhile
            const text = error ? null : await pickNote(f);
            if (input.files?.[0] !== f) return;
            setNote(text ? { file: f, text } : null);
            onPick(error ? null : f, error);
          }}
          className="text-sm text-muted file:mr-3 file:cursor-pointer file:rounded-control file:border-0 file:h-control file:bg-surface-raised file:px-4 file:text-sm file:font-medium file:text-foreground file:ring-1 file:ring-line-strong file:ring-inset hover:file:ring-line-active"
        />
        <p id={`${id}-hint`} className="text-xs text-subtle">
          {picked
            ? `Ready to upload: ${picked.name} (${formatBytes(picked.size)})`
            : `${FORMATS_TEXT}, up to ${MAX_UPLOAD_BYTES / 1024 / 1024} MB${onPickMany ? " each. Pick several to add a track for each." : ""}`}
        </p>
        {picked && note && note.file.name === picked.name && note.file.size === picked.size && (
          <p className="text-xs text-muted">{note.text}</p>
        )}
        {children}
      </div>
    </Field>
  );
}

/** The thin amber progress bar of every upload (rows, the Projects row and the header indicator, #365). */
export const barClass =
  "h-1.5 w-full appearance-none overflow-hidden rounded-marker bg-line [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-line [&::-webkit-progress-value]:bg-primary";

/** The clip note under the bar once a 24-bit preview is made (#305 mockup A), in our own words. */
export function clipNote(clipped: number): string {
  return `${clipped.toLocaleString("en-US")} ${clipped === 1 ? "sample" : "samples"} clipped in the 24-bit preview: the mix goes above 0 dBFS. Your uploaded file is untouched.`;
}

/**
 * "Preparing…" while the file is hashed, one progress bar while an AIFF's playback copy is made (#305) and again while
 * uploading, and "Finishing…" while the server confirms it. `compact` (a track's status slot, inside an `@container`)
 * leaves the copy's explanation out when the slot is under 20rem wide (a phone, or a narrow TITLE column, #617), where
 * it has room for the time left only.
 */
export function UploadStatus({ phase, compact = false }: { phase: UploadPhase; compact?: boolean }) {
  if (phase.name === "preparing") return <p className="text-sm text-muted">Preparing the upload…</p>;
  const clipped = (phase.name === "uploading" || phase.name === "finishing") && phase.clipped ? (
    <p className="border-l-2 border-line-strong pl-2.5 text-xs text-subtle">{clipNote(phase.clipped)}</p>
  ) : null;
  if (phase.name === "finishing") {
    return (
      <div className="flex flex-col gap-1">
        <p className="text-sm text-muted">Finishing…</p>
        {clipped}
      </div>
    );
  }
  if (phase.name === "copying") {
    const pct = Math.floor(phase.fraction * 100);
    const left = phase.secondsLeft === null ? null : `About ${phase.secondsLeft} s left.`;
    return (
      <div className="flex flex-col gap-1">
        <progress aria-label="Playback copy progress" value={phase.fraction} max={1} className={barClass} />
        <p className="text-sm text-muted">Making a playback copy… {pct}%</p>
        <p className="text-xs text-subtle">
          <span className={compact ? "hidden @xs:inline" : undefined}>
            Chrome and Firefox can&apos;t play AIFF, so your browser makes a FLAC copy for listeners.{" "}
          </span>
          {left ? `${left} ` : ""}Keep this tab open.
        </p>
      </div>
    );
  }
  if (phase.name !== "uploading") return null;
  return (
    <div className="flex flex-col gap-1">
      <progress aria-label="Upload progress" value={phase.loaded} max={phase.total} className={barClass} />
      <p className="text-sm text-muted">
        {phase.retry ? `Retrying (${phase.retry} of ${RETRY_DELAYS_MS.length})… ` : "Uploading… "}
        {formatBytes(phase.loaded)} of {formatBytes(phase.total)} ({Math.floor((phase.loaded / phase.total) * 100)}%)
      </p>
      {phase.withCopy && (
        <p className={cx("text-xs text-subtle", compact && "hidden @xs:block")}>Your AIFF and its playback copy.</p>
      )}
      {clipped}
    </div>
  );
}
