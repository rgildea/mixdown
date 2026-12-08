import "client-only";
import { hashFile } from "@/lib/hash-file";
import { retryDelay } from "@/lib/upload-retry-rules";
import { timeLeft } from "@/lib/delivery-file-rules";
import { callAction, PutError, putWithProgress, sleep, type Failure, type UploadPhase, type VersionUploader } from "@/components/version-upload";
import { createDeliveryFileUrl, finishDeliveryFile, resignDeliveryFile } from "@/app/delivery-file-actions";
import { cancelUpload, checkStorageRoom } from "@/app/projects/upload-actions";

// One extra delivery file's upload (#358, ADR 0003 as for a mix): hash, a PUT signed with the SHA-256, retried by itself
// twice for the same key (#21), then the finish that checks the stored object and adds it. No scan, no playback copy:
// any type, only ever downloaded. Runs in the app-wide queue (`TrackUploads`), so it carries on while the engineer
// moves around /projects, and counts towards the 3 uploads at a time (#338).

export function createDeliveryFileUploader({
  projectId,
  setPhase,
  alive,
}: {
  projectId: string;
  setPhase: (p: UploadPhase) => void;
  alive: () => boolean;
}): VersionUploader {
  const xhrs = new Set<XMLHttpRequest>();
  let aborted = false;
  let hashed: { file: File; sha256: Promise<string | null> } | null = null;
  // Reached storage but the finish failed: a retry finishes the same key instead of uploading again.
  let putDone: { file: File; key: string } | null = null;
  // The key signed and not yet saved: a cancel (or a new file in its place) frees its room at once (RG 2026-12-08).
  let signed: string | null = null;
  const release = () => {
    if (!signed) return;
    const keys = [signed];
    signed = null;
    void cancelUpload({ keys }).catch(() => {}); // best effort: the worker's 2-hour check is the backstop
  };
  const report = (p: UploadPhase) => alive() && setPhase(p);
  const fail = (f: Failure) => {
    report({ name: "error", message: f.error, retryable: f.retryable });
    return false;
  };

  async function upload(_id: string, f: File): Promise<boolean> {
    aborted = false;
    // Room in the studio, before any hashing (ADR 0027 point 7). A retry of a file that reached storage needs none.
    if (putDone?.file !== f) {
      const room = await callAction(() => checkStorageRoom({ size: f.size }));
      if (!alive() || aborted) return false;
      if (!room.ok) return fail(room);
    }
    if (hashed?.file !== f) hashed = { file: f, sha256: hashFile(f) };
    report({ name: "preparing" });
    const sha256 = await hashed.sha256;
    if (!alive() || aborted) return false;
    if (!sha256) {
      hashed = null;
      return fail({ ok: false, error: "Couldn't read the file. Choose it again, or try again.", retryable: true });
    }
    const base = { projectId, filename: f.name, size: f.size, sha256 };

    let key: string;
    if (putDone?.file === f) key = putDone.key;
    else {
      putDone = null;
      release(); // a failed earlier attempt's key: this upload starts over under a new one
      const target = await callAction(() => createDeliveryFileUrl(base));
      if (!target.ok) return fail(target);
      signed = target.key;
      if (!alive() || aborted) {
        release(); // cancelled while the URL was being signed: free it now
        return false;
      }
      key = target.key;
      let put: { url: string; contentType: string; checksum: string; ifNoneMatch: boolean } | null = { ...target, ifNoneMatch: false };
      let retry: number | undefined;
      let startedAt = Date.now();
      for (;;) {
        const sending = put;
        if (!sending) break;
        report({ name: "uploading", loaded: 0, total: f.size, retry });
        try {
          await putWithProgress(
            sending.url,
            f,
            sending.contentType,
            sending.checksum,
            (loaded) =>
              report({ name: "uploading", loaded, total: f.size, retry, timeLeft: timeLeft(loaded, f.size, Date.now() - startedAt) }),
            (x) => xhrs.add(x),
            sending.ifNoneMatch,
          );
          break;
        } catch (e) {
          if (e instanceof PutError && e.kind === "stored") break; // arrived after all
          if (!alive() || aborted) return false;
          console.warn("delivery file upload failed", e);
          const attempt = (retry ?? 0) + 1;
          const wait = retryDelay(attempt);
          if (!(e instanceof PutError && e.kind === "retry") || wait === null) {
            return fail({ ok: false, error: "The upload failed. Check your connection.", retryable: true });
          }
          retry = attempt;
          report({ name: "uploading", loaded: 0, total: f.size, retry });
          await sleep(wait);
          if (!alive() || aborted) return false;
          const again = await callAction(() => resignDeliveryFile({ ...base, key }));
          if (!alive() || aborted) return false;
          if (!again.ok) return fail(again);
          put = "stored" in again.original ? null : { ...again.original, ifNoneMatch: true };
          startedAt = Date.now(); // a retry sends from zero: its own rate
        } finally {
          xhrs.clear();
        }
      }
      putDone = { file: f, key };
    }

    report({ name: "finishing" });
    const done = await callAction(() => finishDeliveryFile({ ...base, key }));
    if (!done.ok) {
      if (done.restart || !done.retryable) putDone = null;
      return fail(done);
    }
    putDone = null;
    signed = null; // saved: the file holds it now
    hashed = null;
    return alive();
  }

  return {
    upload,
    abort: () => {
      aborted = true;
      xhrs.forEach((x) => x.abort());
      release();
    },
  };
}
