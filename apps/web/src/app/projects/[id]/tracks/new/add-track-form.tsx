"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button, ErrorText, Field, Input, PageHeader } from "@/components/ui";
import { VersionFileField, UploadStatus, callAction, isBusy, type UploadPhase } from "@/components/version-upload";
import { createTrack } from "../../../actions";
import { useUploadQueue } from "../../../track-uploads";
import { moveItem, trackHref, trackNumber } from "@/lib/project-rules";
import { ACCEPT_ATTR, FORMATS_TEXT } from "@/lib/upload-rules";
import { addFiles, badTitleMessage } from "@/lib/track-file-rules";
import { DropFeedback, filesLabel, useFileDrop } from "@/components/file-drop";
import { LeftOutNote, TrackFileList, rowTitle, useFileRows } from "@/components/track-file-list";
import { readAudioTags, type AudioTags } from "@/lib/audio-tags";
import { displayedTitle, tagList } from "@/lib/tag-rules";
import { TagListBox } from "@/components/tag-list";

/**
 * Add a track (#199, approved mockup): its mix and a title, appended to the project; opens the project page on it (#246).
 * The upload goes through the project's upload queue (#351, ADR 0022), so it carries on if the engineer leaves the form
 * for the project (its row shows the progress there); while they stay, the form shows it and opens the track when done.
 * The picked file's tags show under the picker and its title tag, else its file name, fills the title until the engineer
 * types; clearing it brings that back (#253, mockup 253-add-track). Only the title tag is used here: the project has its
 * artist, and a new track goes at the end whatever its track number tag says.
 *
 * Several files picked at once (#329, mockup 329-phone; the way to add several on a phone, which has no drag and drop)
 * show New project's track list, numbered after the project's last track. "Add N tracks" hands them to the upload queue,
 * which makes them at the end and uploads them up to 3 at a time, and opens the project page, with progress in their
 * rows, as a drop on the page does.
 */
export function AddTrackForm({ projectId, trackCount, back, meta }: { projectId: string; trackCount: number; back: string; meta: ReactNode }) {
  const [many, setMany] = useState<{ files: File[]; kept?: Kept } | null>(null);
  if (many)
    return (
      <AddTracksForm projectId={projectId} trackCount={trackCount} back={back} initial={many.files} kept={many.kept} onEmpty={() => setMany(null)} />
    );
  return (
    <>
      <PageHeader title="Add a track" back={{ href: `/projects/${projectId}`, label: back }} meta={meta} />
      <AddOneTrack projectId={projectId} onPickMany={(files, kept) => setMany({ files, kept })} />
    </>
  );
}

/** The file already picked on the one-track form when files were dropped there, with the title the engineer typed. */
type Kept = { file: File; typed: string | null };

function AddOneTrack({ projectId, onPickMany }: { projectId: string; onPickMany: (files: File[], kept?: Kept) => void }) {
  const router = useRouter();
  const uploads = useUploadQueue();
  // Making the track, or why that failed; the upload's own phase comes from the queue.
  const [making, setMaking] = useState<UploadPhase>({ name: "idle" });
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  const [fileError, setFileError] = useState<string | null>(null);
  // Kept once created, so "Try again" re-uploads instead of adding a second track.
  const [trackId, setTrackId] = useState<string | null>(null);
  const sent = trackId ? uploads.get(trackId) : null;
  // Waiting its turn (3 others uploading) reads as getting ready.
  const phase: UploadPhase = sent?.queued ? { name: "preparing" } : sent && sent.phase.name !== "idle" ? sent.phase : making;
  const busy = isBusy(phase);
  const [file, setFile] = useState<File | null>(null);
  const [picked, setPicked] = useState<{ name: string; size: number } | null>(null);
  const [tags, setTags] = useState<AudioTags>({});
  // The title the engineer typed, or null to follow the file. Kept when another file is picked.
  const [typed, setTyped] = useState<string | null>(null);
  const pickedFile = useRef<File | null>(null);
  // Files dropped on the page open the track list with any file already picked (one file too: a row there is the same
  // new track, and it keeps the title typed for it), so a drop never opens the file in the tab and ends uploads still
  // running from the project page (#329). Once the track is made (a failed upload's Try again), drops are off: the hook
  // still swallows them.
  const drag = useFileDrop({
    enabled: !busy && trackId === null,
    onDrop: (files) => {
      const f = pickedFile.current;
      onPickMany(f ? [f, ...files] : files, f ? { file: f, typed } : undefined);
    },
  });
  // The badge counts the picked file too: it becomes a row of the list.
  const dragCount = drag === null || drag.count === null ? null : drag.count + (picked ? 1 : 0);
  const fromFile = picked ? displayedTitle(picked.name, tags.title, null) : null;
  const lines = tagList(tags);

  async function uploadAndOpen(id: string, f: File, title: string) {
    if ((await uploads.send(projectId, id, f, 1, title)) && here.current) router.push(trackHref(projectId, id));
  }

  async function onSubmit(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    const title = String(new FormData(e.currentTarget).get("title") ?? "");
    if (trackId && file) return uploadAndOpen(trackId, file, title);
    if (!file) return setFileError(`Choose a ${FORMATS_TEXT} file to upload.`);
    setMaking({ name: "saving" });
    const created = await callAction(() => createTrack({ projectId, title }));
    if (!created.ok) return setMaking({ name: "error", message: created.error, retryable: created.retryable });
    setMaking({ name: "idle" });
    // The track has its title now: picking another file to retry must not change what the field shows.
    setTyped(title);
    setTrackId(created.trackId);
    await uploadAndOpen(created.trackId, file, title);
  }

  return (
    <form onSubmit={onSubmit} className="flex max-w-md flex-col gap-4">
      <DropFeedback drag={drag} badge={dragCount !== null ? `Add ${filesLabel(dragCount)}` : "Add files"} />
      <fieldset disabled={busy} className="flex flex-col gap-4">
        <VersionFileField
          label="Mix file"
          error={fileError}
          picked={picked}
          onPickMany={(files) => onPickMany(files)}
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
        </VersionFileField>
      </fieldset>
      <fieldset disabled={busy || trackId !== null} className="flex flex-col gap-4">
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
          {trackId && (
            <div className="flex items-center gap-3">
              {phase.retryable && file && (
                <Button variant="primary" onClick={() => uploadAndOpen(trackId, file, typed ?? "")} className="w-fit">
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

      {trackId === null && (
        <Button type="submit" variant="primary" size="md" disabled={busy || fileError !== null} className="w-fit">
          {phase.name === "saving" ? "Adding…" : "Add track and upload"}
        </Button>
      )}
    </form>
  );
}

/**
 * Add track with several files (#329, mockup 329-phone): the files as New project lists them (#328, #253), numbered after
 * the project's last track, in file-name order (a track number tag doesn't order them: they go at the end). The tracks
 * are made by the upload queue, which this hands them to with their titles.
 */
function AddTracksForm({
  projectId,
  trackCount,
  back,
  initial,
  kept,
  onEmpty,
}: {
  projectId: string;
  trackCount: number;
  back: string;
  initial: File[];
  kept?: Kept;
  onEmpty: () => void;
}) {
  const router = useRouter();
  const uploads = useUploadQueue();
  const fileInput = useRef<HTMLInputElement>(null);
  const { rows, rowsRef, setRows, checking, leftOut, check, update, remove } = useFileRows({
    onChange: (next) => next.length === 0 && onEmpty(), // every file removed: back to the one-track form
  });
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  // The list takes more files dropped on the page, as New project's does (and a drop never opens the file in the tab).
  const drag = useFileDrop({ enabled: !started, onDrop: (files) => void add(files) });

  // The files picked on the one-track form, checked like any added later.
  useEffect(() => {
    queueMicrotask(() => void add(initial));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once; a second mount in development adds nothing new
  }, []);

  async function add(files: File[]) {
    // The file picked on the one-track form keeps the title typed for it.
    const fresh = (await check(files)).map((row) => (kept?.file === row.file && kept.typed !== null ? { ...row, typed: kept.typed } : row));
    if (fresh.length > 0) setRows(addFiles(rowsRef.current, fresh));
  }

  function onSubmit(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (checking || started) return;
    const list = rowsRef.current;
    const titles = list.map((r) => rowTitle(r).trim());
    const bad = badTitleMessage(titles, trackCount);
    if (bad) return setError(bad);
    setStarted(true);
    // The project page shows them being made, then their uploads in their rows.
    void uploads.addTracks(
      projectId,
      list.map((r, i) => ({ file: r.file, title: titles[i] })),
    );
    router.push(`/projects/${projectId}`);
  }

  const n = rows.length;
  const pick = () => fileInput.current?.click();
  return (
    <>
      <PageHeader title="Add tracks" back={{ href: `/projects/${projectId}`, label: back }} />
      <DropFeedback drag={drag} badge={drag && filesLabel(drag.count) ? `Add ${filesLabel(drag.count)}` : "Add files"} />
      <form onSubmit={onSubmit} className="flex max-w-xl flex-col gap-4">
        <input
          ref={fileInput}
          type="file"
          multiple
          accept={ACCEPT_ATTR}
          tabIndex={-1}
          aria-label="Add files"
          className="sr-only"
          onChange={(e) => {
            const files = Array.from(e.currentTarget.files ?? []);
            e.currentTarget.value = "";
            void add(files);
          }}
        />
        {n > 0 && (
          <TrackFileList
            rows={rows}
            first={trackCount}
            busy={started}
            legend={`${n} ${n === 1 ? "file" : "files"}${trackCount > 0 ? `, added after track ${trackNumber(trackCount - 1)}` : ""}`}
            hint={null}
            dragging={drag !== null}
            onPick={pick}
            onMove={(from, to) => setRows(moveItem(rowsRef.current, from, to))}
            onChange={update}
            onRemove={remove}
          />
        )}
        {checking && <p className="text-sm text-muted">Checking the files…</p>}
        <LeftOutNote leftOut={leftOut} />
        {n === 0 && !checking && (
          <Button onClick={pick} className="w-fit">
            Choose files
          </Button>
        )}
        {error && <ErrorText>{error}</ErrorText>}
        {n > 0 && (
          <Button type="submit" variant="primary" size="md" disabled={checking || started} className="w-fit max-sm:w-full">
            {n === 1 ? "Add 1 track" : `Add ${n} tracks`}
          </Button>
        )}
      </form>
    </>
  );
}
