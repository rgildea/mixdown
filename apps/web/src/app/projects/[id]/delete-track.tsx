"use client";

import { forwardRef, useId, useImperativeHandle, useLayoutEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, ErrorText, Input } from "@/components/ui";
import { DELETED_KEY, plural, titleConfirmed } from "@/lib/track-delete-rules";
import { deleteTrack } from "@/app/project-actions";
import { BusyActions } from "@/components/busy-block";
import { useRefocusOnError } from "@/components/use-refocus-on-error";

export type DeleteTrackHandle = { open: () => void };

/**
 * Delete a track (ADR 0016, #25 mockup A; on the project page since #246, opened from the track's ⋯ menu): a confirm
 * dialog that shows what goes and needs the title typed. On a phone it's a bottom sheet with stacked buttons. The delete
 * is a Server Action that refreshes the page (ADR 0022); the server decides who may. Afterwards the project page shows
 * without it: its "deleted" alert shows and the first track is selected.
 */
export const DeleteTrackDialog = forwardRef<
  DeleteTrackHandle,
  {
    trackId: string;
    projectId: string;
    title: string;
    versionCount: number;
    commentCount: number;
    /** Runs just before the delete: stops the track's upload, if one is running (#344). */
    beforeDelete?: () => void;
  }
>(function DeleteTrackDialog({ trackId, projectId, title, versionCount, commentCount, beforeDelete }, ref) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ids = { title: useId(), field: useId(), error: useId() };
  // The dialog closes once the page without the track has painted (#812): `pending` lasts until then. Usually it goes with
  // its track's row; a header's dialog can stay for the next track.
  const deleted = useRef(false);
  useLayoutEffect(() => {
    if (pending || !deleted.current) return;
    deleted.current = false;
    dialogRef.current?.close();
  }, [pending]);
  const fieldRef = useRefocusOnError(error, pending);
  const confirmed = titleConfirmed(typed, title);

  useImperativeHandle(ref, () => ({
    open() {
      setTyped("");
      setError(null);
      dialogRef.current?.showModal();
    },
  }));

  function close() {
    if (!pending) dialogRef.current?.close();
  }

  function remove() {
    if (!confirmed || pending) return;
    start(async () => {
      setError(null);
      beforeDelete?.();
      const r = await deleteTrack({ trackId }).catch(() => ({ ok: false as const, error: "Couldn't reach the server. Try again." }));
      if (!r.ok) return setError(r.error);
      try {
        sessionStorage.setItem(DELETED_KEY, JSON.stringify({ title: r.title }));
      } catch {}
      // Drop the deleted track's ?track=: the page's alert remounts on the new track count and shows it.
      deleted.current = true;
      router.replace(`/projects/${projectId}`);
    });
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={ids.title}
      onCancel={(e) => {
        // Esc closes, except while the delete is running.
        if (pending) e.preventDefault();
      }}
      className="m-auto w-[480px] max-w-[calc(100%-2rem)] rounded-card border border-line-strong bg-surface-raised p-5 text-foreground shadow-popover backdrop:bg-scrim max-sm:mb-0 max-sm:w-full max-sm:max-w-full max-sm:rounded-b-none"
    >
      <form
        className="flex flex-col gap-3.5"
        onSubmit={(e) => {
          e.preventDefault();
          remove();
        }}
      >
        <h2 id={ids.title} className="text-heading font-semibold">
          Delete {title}?
        </h2>
        <p className="text-muted">This deletes it for you and your client. It can&apos;t be undone.</p>
        <ul className="flex flex-col rounded-control border border-line text-sm" data-testid="delete-counts">
          <li className="flex justify-between gap-4 px-3 py-2.5">
            <span>{plural(versionCount, "version")}</span>
            <span className="text-subtle">audio files deleted</span>
          </li>
          <li className="flex justify-between gap-4 border-t border-line px-3 py-2.5">
            <span>{plural(commentCount, "comment")}</span>
            <span className="text-subtle">on all versions</span>
          </li>
        </ul>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={ids.field} className="text-sm font-medium">
            Type <span className="font-semibold">{title}</span> to confirm
          </label>
          <Input
            ref={fieldRef}
            id={ids.field}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            aria-describedby={error ? ids.error : undefined}
            busy={pending}
            className="w-full"
          />
        </div>
        {error && (
          <div id={ids.error}>
            <ErrorText>{error}</ErrorText>
          </div>
        )}
        <BusyActions step={pending ? { label: `Deleting ${title}…` } : null}>
          <div className="flex justify-end gap-3 max-sm:flex-col-reverse">
            <Button onClick={close} className="max-sm:w-full">
              Cancel
            </Button>
            <Button type="submit" variant="danger" disabled={!confirmed} className="max-sm:w-full">
              Delete track
            </Button>
          </div>
        </BusyActions>
      </form>
    </dialog>
  );
});
