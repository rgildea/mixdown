"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, ErrorText, Field, Input, PageHeader, cx } from "@/components/ui";
import { callAction, useUnloadWarning } from "@/components/version-upload";
import { DropFeedback, filesLabel, takeHandedOverFiles, useFileDrop } from "@/components/file-drop";
import { StudioOnly } from "@/components/studio-only";
import { createProject } from "../actions";
import { useUploadQueue, type NewTrack } from "../track-uploads";
import { moveItem, trackHref } from "@/lib/project-rules";
import { ACCEPT_ATTR, formatBytes, FORMATS_TEXT, MAX_UPLOAD_BYTES } from "@/lib/upload-rules";
import { badTitleMessage } from "@/lib/track-file-rules";
import { LEAVE_SAVING_MESSAGE } from "@/lib/drop-rules";
import { addInOrder, listOrderText, projectFields, type ListOrder } from "@/lib/tag-rules";
import { TagListBox } from "@/components/tag-list";
import { LeftOutNote, TrackFileList, rowTitle, useFileRows } from "@/components/track-file-list";

/**
 * New project (#199), started from the files (#328, mockup A): drop or pick one or more mixes and each becomes a track,
 * titled from its file name and in file-name order, which the engineer can change before creating. Files come first,
 * then Title, Artist (shown to clients) and Client (studio only). One file is a single: no list, and the track takes the
 * project's title, filled from the file name. Creating makes the project, then hands the files to the upload queue
 * (#351, ADR 0022), which makes the tracks in order and uploads them as a drop on the project does; the project opens on
 * its first track, with each file's progress and Try again in its row, and the uploads carry on wherever the engineer
 * goes in /projects. With no file it opens the empty project.
 *
 * Tags (#253, mockup A): each file's tags are read as it's added. A title tag replaces the file-name title, typed text
 * replaces both, and clearing a title brings the tag (else the file name) back (`displayedTitle`). Each row says where
 * its title came from and opens its tag list in place. Several files are put in track number order when every one has
 * a track number tag. The project title and artist are filled from the tags only when every file agrees; otherwise the
 * hint lists what the files say. Nothing typed is ever overwritten. Tags are only shown here, never stored (#335).
 */

/** A project field: what the engineer typed, or null to show what the tags fill in. */
type Typed = string | null;
/** Kept once the project is made, so "Try again" makes only the tracks still missing, never a second project. */
type Created = { projectId: string; tracks: NewTrack[]; made: string[] };
type Failure = { message: string; retryable: boolean };

export function NewProjectForm() {
  const router = useRouter();
  const uploads = useUploadQueue();
  const fileInput = useRef<HTMLInputElement>(null);

  // Read synchronously by the handlers (after awaits), so each has a ref beside its state.
  const { rows, rowsRef, setRows, checking, leftOut, check, update, remove } = useFileRows({
    onChange: (next) => next.length === 0 && arrange("file-name"), // an emptied list starts over
  });
  const [order, setOrder] = useState<ListOrder>("file-name");
  const orderRef = useRef(order);
  // The project title and artist the engineer typed; until then (null) they follow the files (`projectFields`).
  const [title, setTitle] = useState<Typed>(null);
  const [artist, setArtist] = useState<Typed>(null);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<Failure | null>(null);
  const [created, setCreated] = useState<Created | null>(null);

  const fields = projectFields(rows, title, artist);
  const filled = projectFields(rows, null, null); // what clearing a field goes back to
  const locked = saving || created !== null;
  // Leaving while the tracks are being made would leave a part-made project that Try again can't finish.
  useUnloadWarning(saving, { message: LEAVE_SAVING_MESSAGE });

  function arrange(o: ListOrder) {
    orderRef.current = o;
    setOrder(o);
  }

  async function add(files: File[]) {
    if (locked || files.length === 0) return;
    const fresh = await check(files);
    if (fresh.length === 0) return;
    const next = addInOrder(orderRef.current, rowsRef.current, fresh);
    arrange(next.order);
    setRows(next.list);
  }

  // Files dropped on the Projects page arrive with the page (#328); this page takes drops too.
  useEffect(() => {
    // Taken once (a second mount in development finds none); checked like picked files, just after the first render.
    const handed = takeHandedOverFiles();
    if (handed) queueMicrotask(() => void add(handed));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival; `add` works from refs
  }, []);
  const drag = useFileDrop({ enabled: !locked, onDrop: (files) => void add(files) });

  async function onSubmit(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (checking || saving) return;
    const form = new FormData(e.currentTarget);
    setError(null);
    let c = created;
    if (!c) {
      const list = rowsRef.current;
      const projectTitle = fields.title.value;
      const titles = list.map((r) => rowTitle(r).trim());
      // Each track's title is checked before anything is made, so a bad one can still be fixed. A single's track takes
      // the project's title (#199), which the server checks.
      const bad = list.length > 1 ? badTitleMessage(titles) : null;
      if (bad) return setError({ message: bad, retryable: false });
      setSaving(true);
      const p = await callAction(() =>
        createProject({ title: projectTitle, artist: fields.artist.value, clientName: String(form.get("client_name") ?? "") }),
      );
      if (!p.ok) {
        setSaving(false);
        return setError({ message: p.error, retryable: p.retryable });
      }
      const tracks = list.map((r, i) => ({ title: list.length === 1 ? projectTitle.trim() : titles[i], file: r.file }));
      c = { projectId: p.projectId, tracks, made: [] };
      setCreated(c);
    } else setSaving(true);
    if (c.tracks.length === 0) return router.push(`/projects/${c.projectId}`);

    // The queue makes the tracks still missing, in order (their positions come from the database), and uploads them.
    // Kept: cancelling one of their uploads leaves the track, as it always did for New project (#351).
    const r = await uploads.addTracks(c.projectId, c.tracks.slice(c.made.length), { keep: true });
    c = { ...c, made: [...c.made, ...r.trackIds] };
    setCreated(c);
    setSaving(false);
    if (r.error) return setError({ message: r.error, retryable: r.retryable });
    uploads.clearNote(c.projectId); // a failed try's note, now made good
    router.push(trackHref(c.projectId, c.made[0]));
  }

  const n = rows.length;
  const single = n === 1 ? rows[0] : null;
  const pick = () => fileInput.current?.click();
  const dragLabel = drag ? filesLabel(drag.count) : "";
  const { legend, hint: listHint } = listOrderText(order, rows);

  return (
    <main className="flex flex-col gap-6">
      <PageHeader title="New project" back={{ href: "/projects", label: "Projects" }} />
      <DropFeedback drag={drag} badge={dragLabel ? `Add ${dragLabel}` : "Add files"} />
      <form onSubmit={onSubmit} className="flex max-w-xl flex-col gap-4">
        {/* One picker for every state: "Choose files" and "Add files" open it. Several files at once, iPhone too. */}
        <input
          ref={fileInput}
          id="file"
          type="file"
          multiple
          accept={ACCEPT_ATTR}
          tabIndex={-1}
          aria-label={n > 1 ? "Add files" : "Mix"}
          className="sr-only"
          onChange={(e) => {
            const files = Array.from(e.currentTarget.files ?? []);
            e.currentTarget.value = ""; // picking the same file again still reports it
            void add(files);
          }}
        />

        {n > 1 ? (
          <TrackFileList
            rows={rows}
            busy={locked}
            legend={`${n} files${legend ? `, ${legend}` : ""}`}
            hint={listHint}
            dragging={drag !== null}
            onPick={pick}
            onMove={(from, to) => {
              arrange("engineer");
              setRows(moveItem(rowsRef.current, from, to));
            }}
            onChange={update}
            onRemove={remove}
          />
        ) : (
          <Field
            label="Mix"
            htmlFor="file"
            optional={!single}
            hint={
              single
                ? "One file makes a single. Add more files to make an album, one track each."
                : "One file makes a single; several make an album, one track each. Or skip it and add tracks on the project page."
            }
          >
            <fieldset
              disabled={locked}
              className={cx(
                "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card p-4",
                drag
                  ? "border-2 border-dashed border-primary bg-accent-surface"
                  : cx("border border-dashed", single ? "border-line-active bg-surface" : "border-line-strong"),
              )}
            >
              <Button onClick={pick}>Choose files</Button>
              {single ? (
                <>
                  <span className="min-w-0 truncate font-mono text-sm">{single.name}</span>
                  <span className="text-sm text-subtle">{formatBytes(single.size)}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${single.name}`}
                    onClick={() => setRows([])}
                    className="ml-auto inline-flex size-8 items-center justify-center rounded-control text-faint hover:text-foreground"
                  >
                    ×
                  </button>
                </>
              ) : (
                <span className="text-xs text-subtle">
                  <span className="pointer-coarse:hidden">or drop them here · </span>
                  {FORMATS_TEXT}, up to {MAX_UPLOAD_BYTES / 1024 / 1024} MB each
                </span>
              )}
            </fieldset>
            {single?.note && <p className="text-xs text-muted">{single.note}</p>}
            {single && single.lines.length > 0 && <TagListBox lines={single.lines} label={`Tags in ${single.name}`} />}
          </Field>
        )}

        {checking && <p className="text-sm text-muted">Checking the files…</p>}
        <LeftOutNote leftOut={leftOut} />

        <fieldset disabled={locked} className="flex flex-col gap-4">
          <Field label="Title" htmlFor="title" hint={fields.title.hint}>
            <Input
              id="title"
              name="title"
              required
              maxLength={200}
              value={fields.title.value}
              onChange={(e) => setTitle(e.currentTarget.value)}
              // Cleared: back to what the files say (the title tag or file name, or the shared album tag).
              // With nothing to go back to, what was typed stays (the server says why spaces aren't a title).
              onBlur={() => title !== null && title.trim() === "" && filled.title.value !== "" && setTitle(null)}
            />
          </Field>
          <Field label="Artist" htmlFor="artist" optional hint={fields.artist.hint}>
            {/* Not restored when cleared: no artist is a fine answer for an optional field. */}
            <Input id="artist" name="artist" maxLength={200} value={fields.artist.value} onChange={(e) => setArtist(e.currentTarget.value)} />
          </Field>
          <Field label={<>Client <StudioOnly /></>} htmlFor="client_name" optional hint="For your studio only. Clients never see it.">
            <Input id="client_name" name="client_name" maxLength={200} />
          </Field>
        </fieldset>

        {error && (
          <div className="flex flex-col gap-2">
            <ErrorText>{error.message}</ErrorText>
            {created && (
              <div className="flex items-center gap-3">
                {error.retryable && (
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
          <Button type="submit" variant="primary" size="md" disabled={saving || checking} className="w-fit max-sm:w-full">
            {saving ? "Creating…" : n > 1 ? `Create project and upload ${n} tracks` : "Create project"}
          </Button>
        )}
        {created && saving && <p className="text-sm text-muted">Creating the tracks…</p>}
      </form>
    </main>
  );
}
