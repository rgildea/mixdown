"use client";

import { forwardRef, useId, useImperativeHandle, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, ErrorText, Input } from "@/components/ui";
import { DELETED_KEY, plural, titleConfirmed, type DeleteSongResult } from "@/lib/song-delete-rules";

export type DeleteTrackHandle = { open: () => void };

/**
 * Delete a track (ADR 0016, #25 mockup A; on the project page since #246, opened from the track's ⋯ menu): a confirm
 * dialog that shows what goes and needs the title typed. On a phone it's a bottom sheet with stacked buttons. The delete
 * is a fetch to DELETE /api/songs/:id (#72); the server decides who may. Afterwards the project page re-renders without
 * it: its "deleted" alert shows and the first track is selected.
 */
export const DeleteTrackDialog = forwardRef<
  DeleteTrackHandle,
  {
    songId: string;
    projectId: string;
    title: string;
    versionCount: number;
    commentCount: number;
    /** Runs just before the delete: stops the track's upload, if one is running (#344). */
    beforeDelete?: () => void;
  }
>(function DeleteTrackDialog({ songId, projectId, title, versionCount, commentCount, beforeDelete }, ref) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ids = { title: useId(), field: useId() };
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
      try {
        const res = await fetch(`/api/songs/${songId}`, { method: "DELETE", headers: { "content-type": "application/json" } });
        const r = (await res.json()) as DeleteSongResult;
        if (!r.ok) {
          setError(r.error);
          return;
        }
        try {
          sessionStorage.setItem(DELETED_KEY, JSON.stringify({ title: r.title, storageFailed: r.storageFailed }));
        } catch {}
        // Drop the deleted track's ?song= and re-render: the page's alert remounts on the new track count and shows it.
        dialogRef.current?.close();
        router.replace(`/projects/${projectId}`);
        router.refresh();
      } catch {
        setError("Couldn't reach the server. Try again.");
      }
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
            id={ids.field}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            disabled={pending}
            className="w-full"
          />
        </div>
        {error && <ErrorText>{error}</ErrorText>}
        <div className="flex justify-end gap-3 max-sm:flex-col-reverse">
          <Button onClick={close} disabled={pending} className="max-sm:w-full">
            Cancel
          </Button>
          <Button type="submit" variant="danger" disabled={!confirmed || pending} className="max-sm:w-full">
            {pending ? "Deleting…" : "Delete track"}
          </Button>
        </div>
      </form>
    </dialog>
  );
});
