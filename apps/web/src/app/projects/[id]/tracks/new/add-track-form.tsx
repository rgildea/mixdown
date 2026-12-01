"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button, ErrorText, Field, Input, PageHeader } from "@/components/ui";
import { MixFileField, UploadStatus, callAction, checkPickedFile, pickNote, useMixUpload } from "@/components/mix-upload";
import { createTrack } from "../../../actions";
import { moveItem, parseTitle, trackHref, trackNumber } from "@/lib/project-rules";
import { ACCEPT_ATTR, FORMATS_TEXT } from "@/lib/upload-rules";
import { addFiles, leftOutReason } from "@/lib/track-file-rules";
import { DropFeedback, filesLabel, handOverFiles, useFileDrop } from "@/components/file-drop";
import { TrackFileList, fileListRow, rowTitle, type FileListRow } from "@/components/track-file-list";
import { readAudioTags, type AudioTags } from "@/lib/audio-tags";
import { displayedTitle, tagList } from "@/lib/tag-rules";
import { TagListBox } from "@/components/tag-list";

/**
 * Add a track (#199, approved mockup): its mix and a title, appended to the project; opens the project page on it (#246).
 * The picked file's tags show under the picker and its title tag, else its file name, fills the title until the engineer
 * types; clearing it brings that back (#253, mockup 253-add-track). Only the title tag is used here: the project has its
 * artist, and a new track goes at the end whatever its track number tag says.
 *
 * Several files picked at once (#329, mockup 329-phone; the way to add several on a phone, which has no drag and drop)
 * show New project's track list, numbered after the project's last track. "Add N tracks" opens the project page, which
 * makes them at the end and uploads them up to 3 at a time with progress in their rows, as a drop on the page does.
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
  // Files dropped on the page open the track list with any file already picked (one file too: a row there is the same
  // new track, and it keeps the title typed for it), so a drop never opens the file in the tab and ends uploads still
  // running from the project page (#329). Once the track is made (a failed upload's Try again), drops are off: the hook
  // still swallows them.
  const drag = useFileDrop({
    enabled: !busy && songId === null,
    onDrop: (files) => {
      const f = pickedFile.current;
      onPickMany(f ? [f, ...files] : files, f ? { file: f, typed } : undefined);
    },
  });
  // The badge counts the picked file too: it becomes a row of the list.
  const dragCount = drag === null || drag.count === null ? null : drag.count + (picked ? 1 : 0);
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
      <DropFeedback drag={drag} badge={dragCount !== null ? `Add ${filesLabel(dragCount)}` : "Add files"} />
      <fieldset disabled={busy} className="flex flex-col gap-4">
        <MixFileField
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

/**
 * Add track with several files (#329, mockup 329-phone): the files as New project lists them (#328, #253), numbered after
 * the project's last track, in file-name order (a track number tag doesn't order them: they go at the end). The tracks
 * are made by the project page, which this hands them to with their titles.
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
  const fileInput = useRef<HTMLInputElement>(null);
  const [rows, setRowsState] = useState<FileListRow[]>([]);
  const rowsRef = useRef(rows);
  const [checking, setChecking] = useState(0);
  const [leftOut, setLeftOut] = useState<{ name: string; reason: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  // The list takes more files dropped on the page, as New project's does (and a drop never opens the file in the tab).
  const drag = useFileDrop({ enabled: !started, onDrop: (files) => void add(files) });

  // The files picked on the one-track form, checked like any added later.
  useEffect(() => {
    queueMicrotask(() => void add(initial));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once; a second mount in development adds nothing new
  }, []);

  function setRows(next: FileListRow[]) {
    rowsRef.current = next;
    setRowsState(next);
    if (next.length === 0) onEmpty(); // every file removed: back to the one-track form
  }

  async function add(files: File[]) {
    setChecking((n) => n + 1);
    const checked = await Promise.all(
      files.map(async (file) => {
        const err = await checkPickedFile(file);
        if (err) return { file, err, note: null, tags: {} };
        const [note, tags] = await Promise.all([pickNote(file), readAudioTags(file)]);
        return { file, err, note, tags };
      }),
    );
    setChecking((n) => n - 1);
    setLeftOut(checked.flatMap((c) => (c.err ? [{ name: c.file.name, reason: leftOutReason(c.err) }] : [])));
    // The file picked on the one-track form keeps the title typed for it.
    const fresh = checked
      .filter((c) => !c.err)
      .map(({ file, note, tags }) => {
        const row = fileListRow(file, tags, note);
        return kept?.file === file && kept.typed !== null ? { ...row, typed: kept.typed } : row;
      });
    if (fresh.length > 0) setRows(addFiles(rowsRef.current, fresh));
  }

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (checking > 0 || started) return;
    const list = rowsRef.current;
    const titles = list.map((r) => rowTitle(r).trim());
    const bad = titles.findIndex((t) => !parseTitle(t).ok);
    if (bad >= 0) return setError(`Track ${trackNumber(trackCount + bad)}: the title must be 1–200 characters.`);
    setStarted(true);
    handOverFiles(
      list.map((r) => r.file),
      projectId,
      titles,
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
            onChange={(key, change) => setRows(rowsRef.current.map((x) => (x.key === key ? { ...x, ...change } : x)))}
            onRemove={(key) => setRows(rowsRef.current.filter((x) => x.key !== key))}
          />
        )}
        {checking > 0 && <p className="text-sm text-muted">Checking the files…</p>}
        {leftOut.length > 0 && (
          <div role="status" className="flex flex-col gap-1 rounded-control border border-line-strong bg-surface-sunken px-4 py-3 text-sm text-muted">
            {leftOut.map((l, i) => (
              <p key={i}>
                Left out <span className="font-mono text-foreground">{l.name}</span>
                {l.reason}
              </p>
            ))}
          </div>
        )}
        {n === 0 && checking === 0 && (
          <Button onClick={pick} className="w-fit">
            Choose files
          </Button>
        )}
        {error && <ErrorText>{error}</ErrorText>}
        {n > 0 && (
          <Button type="submit" variant="primary" size="md" disabled={checking > 0 || started} className="w-fit max-sm:w-full">
            {n === 1 ? "Add 1 track" : `Add ${n} tracks`}
          </Button>
        )}
      </form>
    </>
  );
}
