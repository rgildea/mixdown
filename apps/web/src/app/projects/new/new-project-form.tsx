"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, ErrorText, Field, Input, PageHeader, cx } from "@/components/ui";
import {
  UploadStatus,
  callAction,
  checkPickedFile,
  createMixUploader,
  isBusy,
  pickNote,
  useUnloadWarning,
  type MixUploader,
  type UploadPhase,
} from "@/components/mix-upload";
import { DropFeedback, filesLabel, takeHandedOverFiles, useFileDrop } from "@/components/file-drop";
import { StudioOnly } from "@/components/studio-only";
import { createProject, createTrack } from "../actions";
import { moveItem, parseTitle, trackCount, trackHref, trackNumber } from "@/lib/project-rules";
import { ACCEPT_ATTR, formatBytes, FORMATS_TEXT, MAX_UPLOAD_BYTES } from "@/lib/upload-rules";
import { addFiles, leftOutReason, startUploads, uploadSummary, type QueueState } from "@/lib/track-file-rules";
import { readAudioTags } from "@/lib/audio-tags";
import { LEAVE_SAVING_MESSAGE } from "@/lib/drop-rules";
import {
  byTrackNumber,
  displayedTitle,
  foundList,
  projectArtistFromTags,
  projectTitleFromTags,
  trackNumberFromTag,
} from "@/lib/tag-rules";
import { TagListBox } from "@/components/tag-list";
import { TrackFileList, fileListRow, rowTitle, type FileListRow } from "@/components/track-file-list";

/**
 * New project (#199), started from the files (#328, mockup A): drop or pick one or more mixes and each becomes a track,
 * titled from its file name and in file-name order, which the engineer can change before creating. Files come first,
 * then Title, Artist (shown to clients) and Client (studio only). One file is a single: no list, and the track takes the
 * project's title, filled from the file name. Creating makes the project and all its tracks, then uploads the files one
 * at a time in order, each with its own progress and Try again (`UploadQueue`). With no file it opens the empty project.
 *
 * Tags (#253, mockup A): each file's tags are read as it's added. A title tag replaces the file-name title, typed text
 * replaces both, and clearing a title brings the tag (else the file name) back (`displayedTitle`). Each row says where
 * its title came from and opens its tag list in place. Several files are put in track number order when every one has
 * a track number tag. The project title and artist are filled from the tags only when every file agrees; otherwise the
 * hint lists what the files say. Nothing typed is ever overwritten. Tags are only shown here, never stored (#335).
 */

type Row = FileListRow;
/** How the track list is ordered, for its legend: by tags, by file name, or as the engineer arranged it. */
type Order = "track-number" | "file-name" | "engineer";
/** A project field: what the engineer typed, or null to show what the tags fill in. */
type Typed = string | null;
type Track = { songId: string | null; title: string; file: File };
type Created = { projectId: string; title: string; artist: string; tracks: Track[] };
type Failure = { message: string; retryable: boolean };


const TITLE_HINT = "The single or album name your client sees.";
const ARTIST_HINT = "Shown to your client.";

/**
 * The project Title and Artist fields: what was typed, else what the files' tags fill in, with a hint saying where a
 * value came from or, when the files disagree, what they say (mockups 253-a, 253-a-mixed). One file is a single: its
 * title is the track's (title tag, else file name). Several: the album tag they share. Artist: the album artist tag
 * they share, else the artist tag. With no tags at all there's nothing to say beyond the usual hint (253-a-notags).
 */
function projectFields(rows: Row[], title: Typed, artist: Typed) {
  const n = rows.length;
  const tags = rows.map((r) => r.tags);
  let t = { value: "", hint: TITLE_HINT };
  if (n === 1) {
    const d = displayedTitle(rows[0].name, rows[0].tags.title, null);
    t = { value: d.title, hint: `${d.source === "tag" ? "From the file's title tag." : "From the file name."} ${TITLE_HINT}` };
  } else if (n > 1) {
    const p = projectTitleFromTags(tags);
    if (p.kind === "agreed") t = { value: p.value, hint: `From the album tag, the same on all ${n} files.` };
    else if (p.kind === "disagree") t.hint = `${TITLE_HINT} The files don't share an album tag.`;
  }
  let a = { value: "", hint: ARTIST_HINT };
  if (n > 0) {
    const p = projectArtistFromTags(tags);
    if (p.kind === "agreed") a = { value: p.value, hint: `From the ${p.tag} tag${n > 1 ? `, the same on all ${n} files` : ""}. ${ARTIST_HINT}` };
    else if (p.kind === "disagree") a.hint = `${ARTIST_HINT} The files name different artists: ${foundList(p.found)}.`;
  }
  return {
    title: title === null ? t : { value: title, hint: TITLE_HINT },
    artist: artist === null ? a : { value: artist, hint: ARTIST_HINT },
  };
}

export function NewProjectForm() {
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);

  // Read synchronously by the handlers (after awaits), so each has a ref beside its state.
  const [rows, setRowsState] = useState<Row[]>([]);
  const rowsRef = useRef(rows);
  const [order, setOrder] = useState<Order>("file-name");
  const orderRef = useRef(order);
  // The project title and artist the engineer typed; until then (null) they follow the files (`projectFields`).
  const [title, setTitle] = useState<Typed>(null);
  const [artist, setArtist] = useState<Typed>(null);

  const [leftOut, setLeftOut] = useState<{ name: string; reason: string }[]>([]);
  const [checking, setChecking] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<Failure | null>(null);
  // Kept once created, so "Try again" carries on instead of creating a second project or track.
  const [created, setCreated] = useState<Created | null>(null);
  const [uploads, setUploads] = useState<{ projectId: string; tracks: { songId: string; title: string; file: File }[] } | null>(null);

  const fields = projectFields(rows, title, artist);
  const filled = projectFields(rows, null, null); // what clearing a field goes back to
  const locked = saving || created !== null;
  // Leaving while the tracks are being made would leave a part-made project that Try again can't finish.
  useUnloadWarning(saving, { message: LEAVE_SAVING_MESSAGE });

  function setRows(next: Row[]) {
    rowsRef.current = next;
    setRowsState(next);
    if (next.length === 0) arrange("file-name"); // an emptied list starts over
  }

  function arrange(o: Order) {
    orderRef.current = o;
    setOrder(o);
  }

  async function add(files: File[]) {
    if (locked || files.length === 0) return;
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
    const fresh: Row[] = checked.filter((c) => !c.err).map(({ file, note, tags }) => fileListRow(file, tags, note));
    if (fresh.length === 0) return;
    const before = rowsRef.current;
    const list = addFiles(before, fresh);
    // Track number order when every file has a track number tag (RG, 2026-11-30), unless the engineer has arranged them.
    const numbered = orderRef.current === "engineer" ? null : byTrackNumber(list);
    if (numbered) arrange("track-number");
    else if (before.length === 0) arrange("file-name");
    else arrange("engineer"); // the new ones after the listed ones: no longer one order the legend can name
    setRows(numbered ?? list);
  }

  const updateRow = (key: string, change: Partial<Row>) => setRows(rowsRef.current.map((x) => (x.key === key ? { ...x, ...change } : x)));

  // Files dropped on the Projects page arrive with the page (#328); this page takes drops too.
  useEffect(() => {
    // Taken once (a second mount in development finds none); checked like picked files, just after the first render.
    const handed = takeHandedOverFiles();
    if (handed) queueMicrotask(() => void add(handed));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival; `add` works from refs
  }, []);
  const drag = useFileDrop({ enabled: !locked, onDrop: (files) => void add(files) });

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (checking > 0 || saving) return;
    const form = new FormData(e.currentTarget);
    setError(null);
    let c = created;
    if (!c) {
      const list = rowsRef.current;
      const projectTitle = fields.title.value;
      const titles = list.map(rowTitle);
      // Each track's title is checked before anything is made, so a bad one can still be fixed.
      if (list.length > 1) {
        const bad = titles.findIndex((t) => !parseTitle(t).ok);
        if (bad >= 0) return setError({ message: `Track ${trackNumber(bad)}: the title must be 1–200 characters.`, retryable: false });
      }
      setSaving(true);
      const artist = fields.artist.value;
      const p = await callAction(() => createProject({ title: projectTitle, artist, clientName: String(form.get("client_name") ?? "") }));
      if (!p.ok) {
        setSaving(false);
        return setError({ message: p.error, retryable: p.retryable });
      }
      // A single's track takes the project's title (#199); several keep their own.
      const tracks = list.map((r, i) => ({ songId: null, title: list.length === 1 ? projectTitle.trim() : titles[i].trim(), file: r.file }));
      c = { projectId: p.projectId, title: projectTitle.trim(), artist: artist.trim(), tracks };
      setCreated(c);
    } else setSaving(true);
    if (c.tracks.length === 0) return router.push(`/projects/${c.projectId}`);

    // All the tracks first, in order (their positions come from the database), then the uploads.
    for (let i = 0; i < c.tracks.length; i++) {
      const cur: Created = c;
      if (cur.tracks[i].songId) continue;
      const t = await callAction(() => createTrack({ projectId: cur.projectId, title: cur.tracks[i].title }));
      if (!t.ok) {
        setSaving(false);
        return setError({ message: t.error, retryable: t.retryable });
      }
      const songId: string = t.songId;
      c = { ...cur, tracks: cur.tracks.map((x, j) => (j === i ? { ...x, songId } : x)) };
      setCreated(c);
    }
    setSaving(false);
    setUploads({ projectId: c.projectId, tracks: c.tracks.map((t) => ({ songId: t.songId!, title: t.title, file: t.file })) });
  }

  if (uploads && created) {
    return (
      <main className="flex flex-col gap-6">
        <PageHeader
          title={created.title}
          back={{ href: "/projects", label: "Projects" }}
          meta={[created.artist, trackCount(uploads.tracks.length)].filter(Boolean).join(" · ")}
        />
        <UploadQueue projectId={uploads.projectId} tracks={uploads.tracks} />
      </main>
    );
  }

  const n = rows.length;
  const single = n === 1 ? rows[0] : null;
  const pick = () => fileInput.current?.click();
  const dragLabel = drag ? filesLabel(drag.count) : "";
  const anyTags = rows.some((r) => r.lines.length > 0);
  const numberedCount = rows.filter((r) => trackNumberFromTag(r.tags.trackNumber) !== null).length;
  const legend =
    order === "track-number" ? "ordered by their track number tags" : order === "file-name" && anyTags ? "ordered by file name" : null;
  const listHint =
    n > 1 && !anyTags
      ? "No tags in these files. Titles come from the file names."
      : order === "file-name" && numberedCount > 0 && numberedCount < n
        ? "Not every file has a track number tag, so they're in file-name order."
        : null;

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
            onChange={updateRow}
            onRemove={(key) => setRows(rowsRef.current.filter((x) => x.key !== key))}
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
          <Button type="submit" variant="primary" size="md" disabled={saving || checking > 0} className="w-fit max-sm:w-full">
            {saving ? "Creating…" : n > 1 ? `Create project and upload ${n} tracks` : "Create project"}
          </Button>
        )}
        {created && saving && <p className="text-sm text-muted">Creating the tracks…</p>}
      </form>
    </main>
  );
}

/** One mount's uploads: whether it's still mounted, how many are uploading now (#338), the rows waiting, their uploaders. */
type Session = { live: boolean; running: number; queue: number[]; uploaders: MixUploader[] };
type RowState = UploadPhase | { name: "waiting" } | { name: "done" };

function queueState(s: RowState): QueueState {
  if (s.name === "waiting" || s.name === "idle") return "waiting";
  if (s.name === "done") return "done";
  if (s.name === "error") return s.retryable ? "retry" : "failed";
  return "uploading";
}

/**
 * The new project's files uploading up to 3 at a time, started in order (#328 mockup "Creating", #338). A failed file keeps its row and
 * its own Try again, which re-sends to the same track; the others carry on. When every file is in, it opens the project
 * page on the first track. Leaving stops the uploads still running; their tracks wait with "No mix yet".
 */
function UploadQueue({ projectId, tracks }: { projectId: string; tracks: { songId: string; title: string; file: File }[] }) {
  const router = useRouter();
  const [states, setStates] = useState<RowState[]>(() => tracks.map(() => ({ name: "waiting" })));
  const statesRef = useRef(states);
  const done = useRef(tracks.map(() => false));
  // One session per mount (React mounts twice in development): its uploaders and its queue of row indices.
  const session = useRef<Session | null>(null);
  const busy = states.some((s) => s.name === "waiting" || isBusy(s as UploadPhase));
  useUnloadWarning(busy);

  const set = (i: number, s: RowState) => {
    statesRef.current = statesRef.current.map((x, j) => (j === i ? s : x));
    setStates(statesRef.current);
  };

  // Up to 3 rows at a time, started in track order (#338); each one that ends starts the next. Once all are in, open
  // the project.
  function run(s: Session) {
    if (!s.live) return;
    const { start, rest } = startUploads(s.queue, s.running);
    s.queue = rest;
    for (const i of start) {
      s.running++;
      void s.uploaders[i]
        .upload(tracks[i].songId, tracks[i].file)
        .then((ok) => {
          if (!ok) return;
          done.current[i] = true;
          set(i, { name: "done" });
        })
        .finally(() => {
          s.running--;
          run(s);
          if (s.live && s.running === 0 && done.current.every(Boolean)) router.push(trackHref(projectId, tracks[0].songId));
        });
    }
  }

  useEffect(() => {
    const s: Session = {
      live: true,
      running: 0,
      queue: tracks.flatMap((_, i) => (done.current[i] ? [] : [i])),
      uploaders: tracks.map((_, i) => createMixUploader({ setPhase: (p) => set(i, p), alive: () => s.live })),
    };
    session.current = s;
    run(s);
    return () => {
      s.live = false;
      s.uploaders.forEach((u) => u.abort());
    };
    // The tracks are fixed once created.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function retry(i: number) {
    const s = session.current;
    if (!s) return;
    set(i, { name: "waiting" });
    s.queue.push(i);
    run(s);
  }

  return (
    <div className="flex max-w-2xl flex-col gap-3">
      <div className="overflow-hidden rounded-card border border-line bg-surface">
        <ol aria-label="Uploads">
          {tracks.map((t, i) => {
            const st = states[i];
            return (
              <li
                key={t.songId}
                aria-label={t.title}
                className="grid grid-cols-[2rem_1fr] gap-x-3 gap-y-2 border-t border-line px-4 py-3 first:border-t-0 sm:grid-cols-[2rem_1fr_18rem] sm:items-center"
              >
                <span className="font-mono text-sm text-subtle">{trackNumber(i)}</span>
                <div className="min-w-0">
                  <p className="truncate font-medium">{t.title}</p>
                  <p className="truncate font-mono text-xs text-subtle">{t.file.name}</p>
                </div>
                <div className="col-start-2 min-w-0 sm:col-start-3" data-testid="upload-state">
                  {st.name === "waiting" || st.name === "idle" ? (
                    <p className="text-sm text-subtle">Waiting</p>
                  ) : st.name === "done" ? (
                    <p className="flex items-center gap-1.5 text-sm text-muted">
                      <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" className="text-success">
                        <path d="M2.5 7.5l3 3 6-7" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                      Uploaded
                    </p>
                  ) : st.name === "error" ? (
                    <div className="flex flex-col items-start gap-2">
                      <ErrorText>{st.message}</ErrorText>
                      {st.retryable && (
                        <Button size="sm" onClick={() => retry(i)}>
                          Try again
                        </Button>
                      )}
                    </div>
                  ) : (
                    <UploadStatus phase={st} compact />
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </div>
      <p className="text-sm text-subtle" role="status">
        {uploadSummary(states.map(queueState))}
      </p>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button variant="link" onClick={() => router.push(`/projects/${projectId}`)}>
          Go to the project
        </Button>
        {busy && <span className="text-xs text-subtle">Uploads still running stop if you leave.</span>}
      </p>
    </div>
  );
}
