"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Card, ErrorText } from "@/components/ui";
import { MixFileField, UploadStatus, useMixUpload } from "@/components/mix-upload";

/**
 * "Upload new version" on the engineer's song page (#113): the next mix of this song becomes v{n}, the
 * version the song page and the share link play. Studio members only: the page itself is members-only,
 * and the upload actions re-check membership of the song's workspace.
 */
export function NewVersionForm({ songId, nextVersion }: { songId: string; nextVersion: number }) {
  const router = useRouter();
  // After losing a race for v{n}, refresh so the card shows the number "Try again" will get.
  const { phase, setPhase, busy, upload } = useMixUpload({ onRestart: () => router.refresh() });
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  async function send(f: File) {
    setDone(null);
    if (!(await upload(songId, f))) return;
    formRef.current?.reset();
    setFile(null);
    setPhase({ name: "idle" });
    setDone(`Uploaded ${f.name}.`);
    // The page now plays the new version: drop a `?v=N` that would keep an older one open (#87).
    // (A router.replace to the bare path can be served from the router cache; refresh always re-renders.)
    if (new URLSearchParams(window.location.search).has("v")) window.history.replaceState(null, "", window.location.pathname);
    router.refresh();
  }

  return (
    <Card aria-label="Upload new version">
      <div>
        <h2 className="text-heading font-semibold">Upload a new version</h2>
        <p className="text-sm text-subtle">
          It becomes v{nextVersion} and plays on the song page and your client&rsquo;s link. Earlier versions are kept.
        </p>
      </div>
      <form
        ref={formRef}
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (file) void send(file);
          else setFileError("Choose a WAV or MP3 to upload.");
        }}
      >
        <fieldset disabled={busy} className="flex flex-col gap-3">
          <MixFileField
            id="new-version-file"
            label={`Mix for v${nextVersion}`}
            error={fileError}
            picked={file}
            onPick={(f, error) => {
              setFileError(error);
              setFile(f);
              setDone(null);
              if (phase.name === "error") setPhase({ name: "idle" });
            }}
          />
        </fieldset>
        <UploadStatus phase={phase} />
        {phase.name === "error" && <ErrorText>{phase.message}</ErrorText>}
        {done && phase.name === "idle" && (
          <p role="status" className="text-sm text-muted">
            {done}
          </p>
        )}
        <Button type="submit" disabled={busy || fileError !== null} className="w-fit">
          {phase.name === "error" && phase.retryable ? "Try again" : `Upload v${nextVersion}`}
        </Button>
      </form>
    </Card>
  );
}
