"use client";

import { useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, Card, ErrorText, Input } from "@/components/ui";
import { DELETED_KEY, plural, titleConfirmed } from "@/lib/song-delete-rules";
import type { DeleteProjectResult } from "@/lib/project-rules";

/**
 * "Delete this project" (ADR 0017, #199): the song delete's row and dialog (ADR 0016, #25) for a whole project. The
 * dialog counts what goes and needs the title typed; on a phone it's a bottom sheet. A fetch to
 * DELETE /api/projects/:id (#72); the server decides who may.
 */
export function DeleteProject({
  projectId,
  title,
  trackTitles,
  versionCount,
  commentCount,
  activeLinkCount,
}: {
  projectId: string;
  title: string;
  trackTitles: string[];
  versionCount: number;
  commentCount: number;
  activeLinkCount: number;
}) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ids = { title: useId(), field: useId() };
  const confirmed = titleConfirmed(typed, title);
  const tracks = trackTitles.length;
  const names = tracks > 2 ? `${trackTitles.slice(0, 2).join(", ")}, +${tracks - 2}` : trackTitles.join(", ");

  function open() {
    setTyped("");
    setError(null);
    dialogRef.current?.showModal();
  }

  function remove() {
    if (!confirmed || pending) return;
    start(async () => {
      setError(null);
      try {
        const res = await fetch(`/api/projects/${projectId}`, { method: "DELETE", headers: { "content-type": "application/json" } });
        const r = (await res.json()) as DeleteProjectResult;
        if (!r.ok) return setError(r.error);
        try {
          sessionStorage.setItem(DELETED_KEY, JSON.stringify({ title: r.title, storageFailed: r.storageFailed }));
        } catch {}
        router.replace("/projects");
      } catch {
        setError("Couldn't reach the server. Try again.");
      }
    });
  }

  return (
    <Card aria-label="Delete this project">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="flex flex-col gap-0.5">
          <h2 className="font-medium">Delete this project</h2>
          <p className="text-sm text-subtle">
            {tracks === 0
              ? "Deletes the project. It has no tracks."
              : `Deletes ${tracks === 1 ? "its song" : `all ${tracks} songs`}, with every version, comment and share link. This can't be undone.`}
          </p>
        </div>
        <Button variant="danger" onClick={open}>
          Delete project…
        </Button>
      </div>

      <dialog
        ref={dialogRef}
        aria-labelledby={ids.title}
        onCancel={(e) => {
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
          <p className="text-muted">This deletes the project and every song in it, for you and your client. It can&apos;t be undone.</p>
          <ul className="flex flex-col rounded-control border border-line text-sm" data-testid="delete-counts">
            <li className="flex justify-between gap-4 px-3 py-2.5">
              <span>{plural(tracks, "track")}</span>
              <span className="truncate text-subtle">{names}</span>
            </li>
            <li className="flex justify-between gap-4 border-t border-line px-3 py-2.5">
              <span>{plural(versionCount, "version")}</span>
              <span className="text-subtle">audio files deleted</span>
            </li>
            <li className="flex justify-between gap-4 border-t border-line px-3 py-2.5">
              <span>{plural(commentCount, "comment")}</span>
              <span className="text-subtle">on all versions</span>
            </li>
            <li className="flex justify-between gap-4 border-t border-line px-3 py-2.5">
              <span>{plural(activeLinkCount, "active share link")}</span>
              {activeLinkCount > 0 && <span className="text-right text-subtle">clients will see &quot;no longer active&quot;</span>}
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
            <Button onClick={() => !pending && dialogRef.current?.close()} disabled={pending} className="max-sm:w-full">
              Cancel
            </Button>
            <Button type="submit" variant="danger" disabled={!confirmed || pending} className="max-sm:w-full">
              {pending ? "Deleting…" : "Delete project"}
            </Button>
          </div>
        </form>
      </dialog>
    </Card>
  );
}
