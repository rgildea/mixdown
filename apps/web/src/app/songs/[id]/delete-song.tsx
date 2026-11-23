"use client";

import { useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, Card, ErrorText, Input } from "@/components/ui";
import { plural, titleConfirmed, type DeleteSongResult } from "@/lib/song-delete-rules";

/** Where the dialog leaves the outcome for the Songs page's alert (read once, then removed). */
export const DELETED_KEY = "mixdown.deletedSong";

/**
 * "Delete this song" (ADR 0016, #25, mockup A): a row at the bottom of the song page, and a confirm dialog that
 * shows what goes and needs the title typed. On a phone the dialog is a bottom sheet with stacked buttons. The
 * delete is a fetch to DELETE /api/songs/:id (#72); the server decides who may.
 */
export function DeleteSong({
  songId,
  title,
  clientName,
  versionCount,
  commentCount,
  hasActiveLink,
}: {
  songId: string;
  title: string;
  clientName: string | null;
  versionCount: number;
  commentCount: number;
  hasActiveLink: boolean;
}) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ids = { title: useId(), field: useId() };
  const confirmed = titleConfirmed(typed, title);

  function open() {
    setTyped("");
    setError(null);
    dialogRef.current?.showModal();
  }

  function close() {
    if (!pending) dialogRef.current?.close();
  }

  function remove() {
    if (!confirmed || pending) return;
    start(async () => {
      setError(null);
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
        router.replace("/songs");
      } catch {
        setError("Couldn't reach the server. Try again.");
      }
    });
  }

  return (
    <Card aria-label="Delete this song">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="flex flex-col gap-0.5">
          <h2 className="font-medium">Delete this song</h2>
          <p className="text-sm text-subtle">Removes every version, comment and share link. This can&apos;t be undone.</p>
        </div>
        <Button variant="danger" onClick={open}>
          Delete song…
        </Button>
      </div>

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
            <li className="flex justify-between gap-4 border-t border-line px-3 py-2.5">
              <span>{plural(hasActiveLink ? 1 : 0, "active share link")}</span>
              {hasActiveLink && (
                <span className="text-right text-subtle">
                  {clientName ?? "Your client"} will see &quot;no longer active&quot;
                </span>
              )}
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
              {pending ? "Deleting…" : "Delete song"}
            </Button>
          </div>
        </form>
      </dialog>
    </Card>
  );
}
