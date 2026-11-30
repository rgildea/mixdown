"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, ErrorText, Field, Input } from "@/components/ui";
import { MixFileField, UploadStatus, callAction, useMixUpload } from "@/components/mix-upload";
import { createTrack } from "../../../actions";
import { trackHref } from "@/lib/project-rules";
import { FORMATS_TEXT } from "@/lib/upload-rules";
import { readAudioTags, type AudioTags } from "@/lib/audio-tags";
import { displayedTitle, tagList } from "@/lib/tag-rules";
import { TagListBox } from "@/components/tag-list";

/**
 * Add a track (#199, approved mockup): its mix and a title, appended to the project; opens the project page on it (#246).
 * The picked file's tags show under the picker and its title tag, else its file name, fills the title until the engineer
 * types; clearing it brings that back (#253, mockup 253-add-track). Only the title tag is used here: the project has its
 * artist, and a new track goes at the end whatever its track number tag says.
 */
export function AddTrackForm({ projectId }: { projectId: string }) {
  const router = useRouter();
  const { phase, setPhase, busy, fail, upload } = useMixUpload();
  const [fileError, setFileError] = useState<string | null>(null);
  // Kept once created, so "Try again" re-uploads instead of adding a second track.
  const [songId, setSongId] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [picked, setPicked] = useState<{ name: string; size: number } | null>(null);
  const [tags, setTags] = useState<AudioTags>({});
  // The title the engineer typed, or null to follow the file. Kept when another file is picked.
  const [typed, setTyped] = useState<string | null>(null);
  const pickedFile = useRef<File | null>(null);
  const fromFile = picked ? displayedTitle(picked.name, tags.title, null) : null;
  const lines = tagList(tags);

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
    // The track has its title now: picking another file to retry must not change what the field shows.
    setTyped(String(form.get("title") ?? ""));
    setSongId(created.songId);
    await uploadAndOpen(created.songId, file);
  }

  return (
    <form onSubmit={onSubmit} className="flex max-w-md flex-col gap-4">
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
            pickedFile.current = f;
            setTags({});
            if (f)
              void readAudioTags(f).then((t) => {
                if (pickedFile.current === f) setTags(t); // not if another file was picked meanwhile
              });
          }}
        >
          {lines.length > 0 && <TagListBox lines={lines} label={`Tags in ${picked?.name ?? "the file"}`} />}
        </MixFileField>
      </fieldset>
      <fieldset disabled={busy || songId !== null} className="flex flex-col gap-4">
        <Field
          label="Track title"
          htmlFor="title"
          hint={
            typed === null && fromFile
              ? fromFile.source === "tag"
                ? "From the file's title tag. Type to change it; clear it to go back to the tag."
                : "From the file name. Type to change it; clear it to go back to the file name."
              : undefined
          }
        >
          <Input
            id="title"
            name="title"
            required
            maxLength={200}
            value={typed ?? fromFile?.title ?? ""}
            onChange={(e) => setTyped(e.currentTarget.value)}
            // Cleared: back to the title tag, else the file name (RG, 2026-11-27).
            onBlur={() => typed !== null && typed.trim() === "" && fromFile !== null && setTyped(null)}
          />
        </Field>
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
