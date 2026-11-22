"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { checkUpload } from "@/lib/upload-rules";
import { Button, Field, Input, ErrorText } from "@/components/ui";
import { MixFileField, UploadStatus, callAction, useMixUpload } from "@/components/mix-upload";
import { createSong } from "./actions";

export function NewSongForm() {
  const router = useRouter();
  const { phase, setPhase, busy, fail, upload } = useMixUpload();
  const [fileError, setFileError] = useState<string | null>(null);
  // Kept after the song is created so "Try again" re-uploads instead of creating a second song.
  const [songId, setSongId] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [picked, setPicked] = useState<{ name: string; size: number } | null>(null);

  async function uploadAndOpen(id: string, f: File) {
    if (await upload(id, f)) router.push(`/songs/${id}`);
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (songId && file) return uploadAndOpen(songId, file); // song exists: just (re)upload
    const form = new FormData(e.currentTarget);
    const input = form.get("file");
    const f = input instanceof File && input.size > 0 ? input : null;
    if (!f) return setFileError("Choose a WAV or MP3 to upload.");
    const check = checkUpload(f);
    if (!check.ok) return setFileError(check.error);
    setFile(f);

    setPhase({ name: "saving" });
    const created = await callAction(() =>
      createSong({ title: String(form.get("title") ?? ""), clientName: String(form.get("client_name") ?? "") }),
    );
    if (!created.ok) return fail(created);
    setSongId(created.songId);

    await uploadAndOpen(created.songId, f);
  }

  return (
    <form onSubmit={onSubmit} className="flex max-w-md flex-col gap-4">
      <fieldset disabled={busy || songId !== null} className="flex flex-col gap-4">
        <Field label="Title" htmlFor="title">
          <Input id="title" name="title" required maxLength={200} />
        </Field>
        <Field label="Client / artist" htmlFor="client_name" optional>
          <Input id="client_name" name="client_name" maxLength={200} />
        </Field>
      </fieldset>
      <fieldset disabled={busy} className="flex flex-col gap-4">
        <MixFileField
          error={fileError}
          picked={picked}
          onPick={(f, error) => {
            setFileError(error);
            setPicked(f && { name: f.name, size: f.size });
            if (f) setFile(f); // after an error, a newly picked file is what "Try again" uploads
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
              <Button variant="link" onClick={() => router.push("/songs")}>
                {phase.retryable ? "Skip for now" : "Back to songs"}
              </Button>
            </div>
          )}
        </div>
      )}

      {songId === null && (
        <Button type="submit" variant="primary" size="md" disabled={busy || fileError !== null} className="w-fit">
          {phase.name === "saving" ? "Creating…" : "Create song and upload"}
        </Button>
      )}
    </form>
  );
}
