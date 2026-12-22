"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button, ErrorText, Field, Input } from "@/components/ui";
import { callAction, useUnloadWarning } from "@/components/version-upload";
import { DropFeedback, filesLabel, useFileDrop } from "@/components/file-drop";
import { StudioOnly } from "@/components/studio-only";
import { BusyActions, type BusyStep } from "@/components/busy-block";
import { AddFilesField, DialogActions, FilesDialog, makingStep } from "@/components/add-files";
import { createProject } from "./actions";
import { useUploadQueue, type NewTrack } from "./track-uploads";
import { moveItem, trackHref } from "@/lib/project-rules";
import { plural } from "@/lib/track-delete-rules";
import { badTitleMessage } from "@/lib/track-file-rules";
import { LEAVE_SAVING_MESSAGE } from "@/lib/drop-rules";
import { addInOrder, listOrderText, projectFields, type ListOrder } from "@/lib/tag-rules";
import { rowTitle, useFileRows } from "@/components/track-file-list";

/** Opens New project, with files when they were dropped on the Projects page (#328). */
type OpenNewProject = (files?: File[]) => void;
const NewProjectContext = createContext<OpenNewProject | null>(null);

/** Opens the New project dialog: only inside `NewProjectProvider` (the Projects page). */
export function useNewProject(): OpenNewProject {
  const open = useContext(NewProjectContext);
  if (!open) throw new Error("useNewProject needs <NewProjectProvider> (the Projects page)");
  return open;
}

/**
 * The Projects page's New project dialog (#534): its button and a drop on the page (#328) open it. Each opening starts
 * a fresh form, with the dropped files if any. `openOnLoad` (`/projects?new`, where a first sign-in lands, #833) opens it
 * on arrival, then drops `?new` from the URL so a reload or Back doesn't open it again.
 */
export function NewProjectProvider({ openOnLoad, children }: { openOnLoad: boolean; children: ReactNode }) {
  const router = useRouter();
  const [opened, setOpened] = useState<{ n: number; files: File[] } | null>(openOnLoad ? { n: 0, files: [] } : null);
  const [busy, setBusy] = useState(false);
  const openings = useRef(0);
  const open: OpenNewProject = (files = []) => setOpened({ n: ++openings.current, files });
  useEffect(() => {
    if (openOnLoad) router.replace("/projects", { scroll: false });
  }, [openOnLoad, router]);
  return (
    <NewProjectContext.Provider value={open}>
      {children}
      <FilesDialog open={opened !== null} title="New project" busy={busy} onClose={() => setOpened(null)}>
        {opened && <NewProjectForm key={opened.n} initial={opened.files} onBusy={setBusy} onClose={() => setOpened(null)} />}
      </FilesDialog>
    </NewProjectContext.Provider>
  );
}

/** The Projects page's New project button: the page's one amber action. */
export function NewProjectButton() {
  const open = useNewProject();
  return (
    <Button variant="primary" onClick={() => open()}>
      New project
    </Button>
  );
}

/**
 * New project (#199), a dialog on the Projects page since #534, started from the files (#328, mockup A): drop or pick one or more mixes and each becomes a track,
 * titled from its file name and in file-name order, which the engineer can change before creating. Files come first,
 * then Title, Artist (shown to clients) and Client (studio only). One file is a single: no list, and the track takes the
 * project's title, filled from the file name. Creating makes the project, then hands the files to the upload queue
 * (#351, ADR 0022), which makes the tracks in order and uploads them as a drop on the project does; the project opens on
 * its first track, with each file's progress and Try again in its row, and the uploads carry on wherever the engineer
 * goes in /projects. With no file it opens the empty project. From Create until that page paints, the busy block names
 * the step in the action row's place (#812).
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

function NewProjectForm({ initial, onBusy, onClose }: { initial: File[]; onBusy: (busy: boolean) => void; onClose: () => void }) {
  const router = useRouter();
  const uploads = useUploadQueue();

  // Read synchronously by the handlers (after awaits), so each has a ref beside its state.
  const { rows, rowsRef, setRows, checking, leftOut, check, update, remove } = useFileRows({
    onChange: (next) => next.length === 0 && arrange("file-name"), // an emptied list starts over
  });
  const [order, setOrder] = useState<ListOrder>("file-name");
  const orderRef = useRef(order);
  // The project title and artist the engineer typed; until then (null) they follow the files (`projectFields`).
  const [title, setTitle] = useState<Typed>(null);
  const [artist, setArtist] = useState<Typed>(null);

  // The step the busy block names, or null: "Opening…" is never cleared, it goes with this page (#812).
  const [step, setStep] = useState<(BusyStep & { opening?: boolean }) | null>(null);
  const saving = step !== null;
  const [error, setError] = useState<Failure | null>(null);
  const [created, setCreated] = useState<Created | null>(null);

  const fields = projectFields(rows, title, artist);
  const filled = projectFields(rows, null, null); // what clearing a field goes back to
  const locked = saving || created !== null;
  // Leaving while the tracks are being made would leave a part-made project that Try again can't finish.
  useUnloadWarning(saving && !step.opening, { message: LEAVE_SAVING_MESSAGE });
  useEffect(() => onBusy(saving), [saving, onBusy]);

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

  // Files dropped on the Projects page open the dialog with them (#328); it takes more drops while open.
  const arrived = useRef(false);
  useEffect(() => {
    if (arrived.current) return; // a second mount in development adds nothing new
    arrived.current = true;
    if (initial.length > 0) queueMicrotask(() => void add(initial));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival; `add` works from refs
  }, []);
  const drag = useFileDrop({ enabled: !locked, modal: true, onDrop: (files) => void add(files) });

  function openProject(href: string, made: number) {
    const title = fields.title.value.trim();
    setStep({ label: `Opening ${title}…`, detail: made > 0 ? `${plural(made, "track")} made · uploads starting` : undefined, opening: true });
    router.push(href);
  }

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
      setStep({ label: `Creating ${projectTitle.trim()}…` });
      const p = await callAction(() =>
        createProject({ title: projectTitle, artist: fields.artist.value, clientName: String(form.get("client_name") ?? "") }),
      );
      if (!p.ok) {
        setStep(null);
        return setError({ message: p.error, retryable: p.retryable });
      }
      const tracks = list.map((r, i) => ({ title: list.length === 1 ? projectTitle.trim() : titles[i], file: r.file }));
      c = { projectId: p.projectId, tracks, made: [] };
      setCreated(c);
    }
    if (c.tracks.length === 0) return openProject(`/projects/${c.projectId}`, 0);

    // The queue makes the tracks still missing, in order (their positions come from the database), and uploads them.
    // Kept: cancelling one of their uploads leaves the track, as it always did for New project (#351).
    const { tracks, made } = c;
    const r = await uploads.addTracks(c.projectId, tracks.slice(made.length), {
      keep: true,
      onMaking: (i) => setStep(makingStep(made.length + i + 1, tracks.length)),
    });
    c = { ...c, made: [...c.made, ...r.trackIds] };
    setCreated(c);
    if (r.error) {
      setStep(null);
      return setError({ message: r.error, retryable: r.retryable });
    }
    uploads.clearNote(c.projectId); // a failed try's note, now made good
    openProject(trackHref(c.projectId, c.made[0]), c.made.length);
  }

  const n = rows.length;
  const dragLabel = drag ? filesLabel(drag.count) : "";
  const { legend, hint: listHint } = listOrderText(order, rows);

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <DropFeedback drag={drag} badge={dragLabel ? `Add ${dragLabel}` : "Add files"} />
      <AddFilesField
        rows={rows}
        busy={locked}
        legend={`${n} files${legend ? `, ${legend}` : ""}`}
        hint={listHint}
        emptyHint="One file makes a single; several make an album, one track each. Or skip it and add tracks on the project page."
        dragging={drag !== null}
        checking={checking}
        leftOut={leftOut}
        onAdd={(files) => void add(files)}
        onMove={(from, to) => {
          arrange("engineer");
          setRows(moveItem(rowsRef.current, from, to));
        }}
        onChange={update}
        onRemove={remove}
        singleHint="One file makes a single. Add more files to make an album, one track each."
      />

      <fieldset disabled={locked} className="flex flex-col gap-4 disabled:opacity-50">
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

      {error && !saving && (
        <div className="flex flex-col gap-2">
          <ErrorText>{error.message}</ErrorText>
          {created && (
            <div className="flex items-center gap-3">
              {error.retryable && (
                <Button type="submit" variant="primary" className="w-fit">
                  Try again
                </Button>
              )}
              <Button variant="link" onClick={() => openProject(`/projects/${created.projectId}`, 0)}>
                Go to the project
              </Button>
            </div>
          )}
        </div>
      )}

      <BusyActions step={step}>
        {!created && (
          <DialogActions>
            <Button onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={checking}>
              {n > 1 ? `Create project and upload ${n} tracks` : "Create project"}
            </Button>
          </DialogActions>
        )}
      </BusyActions>
    </form>
  );
}
