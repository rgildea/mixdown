"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, ErrorText, Field, Input } from "@/components/ui";
import { MixFileField, UploadStatus, callAction, useMixUpload } from "@/components/mix-upload";
import { StudioOnly } from "@/components/studio-only";
import { createProject, createTrack } from "../actions";
import { trackHref } from "@/lib/project-rules";

/**
 * New project (#199, approved mockup), replacing New song: title, Artist (shown to clients), Client (studio only) and an
 * optional first track. With a file it's a single in one form: the track takes the project's title and the form opens
 * its project page. Without one it opens the empty project page, to add tracks there.
 */
export function NewProjectForm() {
  const router = useRouter();
  const { phase, setPhase, busy, fail, upload } = useMixUpload();
  const [fileError, setFileError] = useState<string | null>(null);
  // Kept once created, so "Try again" re-uploads instead of creating a second project or track.
  const [created, setCreated] = useState<{ projectId: string; songId: string | null; title: string } | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [picked, setPicked] = useState<{ name: string; size: number } | null>(null);

  // A single opens its project page on its one track (#246).
  async function uploadAndOpen(projectId: string, songId: string, f: File) {
    if (await upload(songId, f)) router.push(trackHref(projectId, songId));
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (created?.songId && file) return uploadAndOpen(created.projectId, created.songId, file);
    const form = new FormData(e.currentTarget);
    // Once created, the fields are disabled (and left out of FormData): a retry reuses the title it was created with.
    const title = created?.title ?? String(form.get("title") ?? "");

    setPhase({ name: "saving" });
    let projectId = created?.projectId;
    if (!projectId) {
      const p = await callAction(() =>
        createProject({ title, artist: String(form.get("artist") ?? ""), clientName: String(form.get("client_name") ?? "") }),
      );
      if (!p.ok) return fail(p);
      projectId = p.projectId;
      setCreated({ projectId, songId: null, title });
    }
    if (!file) return router.push(`/projects/${projectId}`);

    const t = await callAction(() => createTrack({ projectId, title }));
    if (!t.ok) return fail(t);
    setCreated({ projectId, songId: t.songId, title });
    await uploadAndOpen(projectId, t.songId, file);
  }

  return (
    <form onSubmit={onSubmit} className="flex max-w-md flex-col gap-4">
      <fieldset disabled={busy || created !== null} className="flex flex-col gap-4">
        <Field label="Title" htmlFor="title" hint="The single or album name your client sees.">
          <Input id="title" name="title" required maxLength={200} />
        </Field>
        <Field label="Artist" htmlFor="artist" optional hint="Shown to your client.">
          <Input id="artist" name="artist" maxLength={200} />
        </Field>
        <Field label={<>Client <StudioOnly /></>} htmlFor="client_name" optional hint="For your studio only. Clients never see it.">
          <Input id="client_name" name="client_name" maxLength={200} />
        </Field>
      </fieldset>
      <fieldset disabled={busy} className="flex flex-col gap-1">
        <MixFileField
          label={
            <>
              First track<span className="font-normal text-subtle"> (optional)</span>
            </>
          }
          required={false}
          error={fileError}
          picked={picked}
          onPick={(f, error) => {
            setFileError(error);
            setPicked(f && { name: f.name, size: f.size });
            setFile(f);
          }}
        />
        <p className="text-xs text-subtle">
          For a single, add the mix here: the track takes the project&apos;s title. Skip it to add tracks from the project page.
        </p>
      </fieldset>

      <UploadStatus phase={phase} />

      {phase.name === "error" && (
        <div className="flex flex-col gap-2">
          <ErrorText>{phase.message}</ErrorText>
          {created && (
            <div className="flex items-center gap-3">
              {phase.retryable && (file || !created.songId) && (
                <Button type="submit" variant="primary" className="w-fit">
                  Try again
                </Button>
              )}
              <Button variant="link" onClick={() => router.push(`/projects/${created.projectId}`)}>
                Go to the project
              </Button>
            </div>
          )}
        </div>
      )}

      {!created && (
        <Button type="submit" variant="primary" size="md" disabled={busy || fileError !== null} className="w-fit">
          {phase.name === "saving" ? "Creating…" : "Create project"}
        </Button>
      )}
    </form>
  );
}
