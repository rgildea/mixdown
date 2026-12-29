import "client-only";

import { forwardRef, useId, useImperativeHandle, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, Dialog, ErrorText, Input, type DialogHandle } from "@/components/ui";
import { DELETED_KEY, plural, titleConfirmed } from "@/lib/track-delete-rules";
import { deleteProject } from "@/app/project-actions";
import { BusyActions } from "@/components/busy-block";
import { useRefocusOnError } from "@/components/use-refocus-on-error";

export type DeleteProjectHandle = { open: () => void };

/** What Delete project… counts (#199), and the active delivery it withdraws first (#934), or null. */
export type DeleteCounts = {
  deliveryId: string | null;
  trackTitles: string[];
  versionCount: number;
  commentCount: number;
  activeLinkCount: number;
};

/**
 * "Delete project…" (ADR 0017, #199): the track delete's dialog (ADR 0016, #25) for a whole project, opened from the
 * project's ⋯ menu (#462) or its row's on the Projects page (#615). It counts what goes and needs the title typed; on a phone it's a bottom sheet. While files are
 * released it lists the delivery, which the same confirm withdraws first (#934). A Server Action (`deleteProject`); the
 * server decides who may.
 */
export const DeleteProjectDialog = forwardRef<
  DeleteProjectHandle,
  DeleteCounts & { projectId: string; title: string; onClose?: () => void }
>(function DeleteProjectDialog({ projectId, title, deliveryId, trackTitles, versionCount, commentCount, activeLinkCount, onClose }, ref) {
  const router = useRouter();
  const dialogRef = useRef<DialogHandle>(null);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ids = { title: useId(), field: useId(), error: useId() };
  const fieldRef = useRefocusOnError(error, pending);
  const confirmed = titleConfirmed(typed, title);
  const tracks = trackTitles.length;
  const names = tracks > 2 ? `${trackTitles.slice(0, 2).join(", ")}, +${tracks - 2}` : trackTitles.join(", ");

  useImperativeHandle(ref, () => ({
    open() {
      setTyped("");
      setError(null);
      dialogRef.current?.showModal();
    },
  }));

  function remove() {
    if (!confirmed || pending) return;
    start(async () => {
      setError(null);
      const r = await deleteProject({ projectId, deliveryId }).catch(() => ({
        ok: false as const,
        // No answer: the first step may have been saved.
        error: `Couldn't reach the server. ${deliveryId ? "The delivery may already be withdrawn. " : ""}Try again.`,
      }));
      if (!r.ok) return setError(r.error);
      try {
        sessionStorage.setItem(DELETED_KEY, JSON.stringify({ title: r.title }));
      } catch {}
      router.replace("/projects");
    });
  }

  return (
    <Dialog
      ref={dialogRef}
      aria-labelledby={ids.title}
      busy={pending}
      onClose={onClose}
      className="w-[480px]"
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
        <p className="text-muted">This deletes the project and every track in it, for you and your client. It can&apos;t be undone.</p>
        <ul className="flex flex-col rounded-control border border-line text-sm" data-testid="delete-counts">
          {deliveryId && (
            <li className="flex justify-between gap-4 border-b border-line px-3 py-2.5">
              <span className="shrink-0">1 delivery</span>
              <span className="text-right text-subtle">withdrawn first; your client can&apos;t download the files</span>
            </li>
          )}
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
        <BusyActions step={pending ? { label: `${deliveryId ? "Withdrawing the delivery and deleting" : "Deleting"} ${title}${tracks > 0 ? ` and its ${tracks === 1 ? "track" : `${tracks} tracks`}` : ""}…` } : null}>
          <div className="flex justify-end gap-3 max-sm:flex-col-reverse">
            <Button onClick={() => dialogRef.current?.close()} className="max-sm:w-full">
              Cancel
            </Button>
            <Button type="submit" variant="danger" disabled={!confirmed} className="max-sm:w-full">
              Delete project
            </Button>
          </div>
        </BusyActions>
      </form>
    </Dialog>
  );
});
