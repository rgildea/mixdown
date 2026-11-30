"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, ErrorText, Field, Input } from "@/components/ui";
import { MixFileField, UploadStatus, callAction, useMixUpload } from "@/components/mix-upload";
import { createTrack } from "../../../actions";
import { trackHref } from "@/lib/project-rules";
import { FORMATS_TEXT } from "@/lib/upload-rules";

/** Add a track (#199, approved mockup): a title and its mix, appended to the project; opens the project page on it (#246). */
export function AddTrackForm({ projectId }: { projectId: string }) {
  const router = useRouter();
  const { phase, setPhase, busy, fail, upload } = useMixUpload();
  const [fileError, setFileError] = useState<string | null>(null);
  // Kept once created, so "Try again" re-uploads instead of adding a second track.
  const [songId, setSongId] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [picked, setPicked] = useState<{ name: string; size: number } | null>(null);

  async function uploadAndOpen(id: string, f: File) {
    if (await upload(id, f)) router.push(trackHref(projectId, id));
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (songId && file) return uploadAndOpen(songId, file);
    if (!file) return setFileError(`Choose a ${FORMATS_TEXT} file to upload.`);
    const form = new FormData(e.currentTarget);
    setPhase({ name: "saving" });
    const created = await callAction(() => createTrack({ projectId, title: String(form.get("title") ?? "") }));
    if (!created.ok) return fail(created);
    setSongId(created.songId);
    await uploadAndOpen(created.songId, file);
  }

  return (
    <form onSubmit={onSubmit} className="flex max-w-md flex-col gap-4">
      <fieldset disabled={busy || songId !== null} className="flex flex-col gap-4">
        <Field label="Track title" htmlFor="title">
          <Input id="title" name="title" required maxLength={200} />
        </Field>
      </fieldset>
      <fieldset disabled={busy} className="flex flex-col gap-4">
        <MixFileField
          label="Mix file"
          error={fileError}
          picked={picked}
          onPick={(f, error) => {
            setFileError(error);
            setPicked(f && { name: f.name, size: f.size });
            // Always, even to null: a pick being checked (#24) must not leave the previous file to upload.
            setFile(f);
          }}
        />
      </fieldset>

      <UploadStatus phase={phase} />

      {phase.name === "error" && (
        <div className="flex flex-col gap-2">
          <ErrorText>{phase.message}</ErrorText>
          {songId && (
            <div className="flex items-center gap-3">
              {phase.retryable && file && (
                <Button variant="primary" onClick={() => uploadAndOpen(songId, file)} className="w-fit">
                  Try again
                </Button>
              )}
              <Button variant="link" onClick={() => router.push(`/projects/${projectId}`)}>
                {phase.retryable ? "Skip for now" : "Back to the project"}
              </Button>
            </div>
          )}
        </div>
      )}

      {songId === null && (
        <Button type="submit" variant="primary" size="md" disabled={busy || fileError !== null} className="w-fit">
          {phase.name === "saving" ? "Adding…" : "Add track and upload"}
        </Button>
      )}
    </form>
  );
}
