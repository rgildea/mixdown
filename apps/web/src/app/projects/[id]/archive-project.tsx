"use client";

import { forwardRef, useId, useImperativeHandle, useRef, useState, useTransition } from "react";
import { setArchived } from "@/app/project-actions";
import { Button, ErrorText } from "@/components/ui";
import { LocalDate } from "@/components/local-date";
import { clientLinkPhrase } from "@/lib/project-rules";

/**
 * Archive and unarchive a project (#136, approved mockup; ADR 0016). Engineer-side only: it leaves the Projects list
 * and nothing else changes. Archive is in the project's ⋯ menu with a small confirm (#462); Unarchive, which undoes it,
 * is on the archived banner and the Archived list, with none. A Server Action that refreshes the page (ADR 0022); the
 * server decides who may.
 */
function useArchive(projectId: string, onDone?: () => void) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  function set(archived: boolean) {
    if (pending) return;
    start(async () => {
      setError(null);
      const r = await setArchived({ projectId, archived }).catch(() => ({ ok: false as const, error: "Couldn't reach the server. Try again." }));
      if (!r.ok) return setError(r.error);
      onDone?.();
    });
  }
  return { set, pending, error, clearError: () => setError(null) };
}

export type ArchiveProjectHandle = { open: () => void };

/** "Archive project…" from the project's ⋯ menu (#462): the confirm dialog's layout, both buttons secondary. */
export const ArchiveProjectDialog = forwardRef<ArchiveProjectHandle, { projectId: string; title: string }>(
  function ArchiveProjectDialog({ projectId, title }, ref) {
    const dialogRef = useRef<HTMLDialogElement>(null);
    const { set, pending, error, clearError } = useArchive(projectId, () => dialogRef.current?.close());
    const titleId = useId();

    useImperativeHandle(ref, () => ({
      open() {
        clearError();
        dialogRef.current?.showModal();
      },
    }));

    return (
      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        onCancel={(e) => {
          if (pending) e.preventDefault();
        }}
        className="m-auto w-[460px] max-w-[calc(100%-2rem)] rounded-card border border-line-strong bg-surface-raised p-5 text-foreground shadow-popover backdrop:bg-scrim max-sm:mb-0 max-sm:w-full max-sm:max-w-full max-sm:rounded-b-none"
      >
        <form
          className="flex flex-col gap-3.5"
          onSubmit={(e) => {
            e.preventDefault();
            set(true);
          }}
        >
          <h2 id={titleId} className="text-heading font-semibold">
            Archive {title}?
          </h2>
          <p className="text-sm text-muted">
            Hides it from your Projects list. Your client&rsquo;s link, comments and reviews keep working.
          </p>
          {error && <ErrorText>{error}</ErrorText>}
          <div className="flex justify-end gap-3 max-sm:flex-col-reverse">
            <Button onClick={() => !pending && dialogRef.current?.close()} disabled={pending} className="max-sm:w-full">
              Cancel
            </Button>
            <Button type="submit" disabled={pending} className="max-sm:w-full">
              {pending ? "Archiving…" : "Archive"}
            </Button>
          </div>
        </form>
      </dialog>
    );
  },
);

/** The banner at the top of an archived project's page. */
export function ArchivedBanner({
  projectId,
  archivedAt,
  clientName,
}: {
  projectId: string;
  archivedAt: string;
  clientName: string | null;
}) {
  const { set, pending, error } = useArchive(projectId);
  return (
    <section aria-label="Archived" className="flex flex-col gap-2 rounded-card border border-line-strong bg-surface px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <p className="text-sm text-subtle">
          <strong className="font-medium text-foreground">
            Archived <LocalDate iso={archivedAt} />.
          </strong>{" "}
          Hidden from your Projects list. {clientLinkPhrase(clientName)} still works.
        </p>
        <Button size="sm" onClick={() => set(false)} disabled={pending}>
          {pending ? "Unarchiving…" : "Unarchive"}
        </Button>
      </div>
      {error && <ErrorText>{error}</ErrorText>}
    </section>
  );
}

/** Unarchive from the Archived projects list. */
export function UnarchiveButton({ projectId, title }: { projectId: string; title: string }) {
  const { set, pending, error } = useArchive(projectId);
  return (
    <span className="flex flex-col items-end gap-1">
      <Button size="sm" aria-label={`Unarchive ${title}`} onClick={() => set(false)} disabled={pending}>
        {pending ? "Unarchiving…" : "Unarchive"}
      </Button>
      {error && <ErrorText>{error}</ErrorText>}
    </span>
  );
}
