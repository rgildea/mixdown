"use client";

import { useCallback, useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, ErrorText, cx } from "@/components/ui";
import { CurrentTag } from "@/components/version-switcher";
import { LocalDate } from "@/components/local-date";
import { MANAGE_VERSIONS_EVENT } from "@/components/mix-review";
import { newestFirst } from "@/lib/version-rules";
import { currentAfterDelete, deleteBlocker, type DeleteVersionResult } from "@/lib/version-delete-rules";

export type ManagedVersion = {
  id: string;
  version_number: number;
  original_filename: string;
  created_at: string;
  comments: number;
  reviewed: boolean;
};

const TrashIcon = () => (
  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2.5 4.5h11M6.5 4.5V3h3v1.5M4 4.5l.7 8.5h6.6l.7-8.5M6.8 7v4M9.2 7v4" />
  </svg>
);

/**
 * Manage versions (#138, approved mockup): a track's versions, newest first, each with its file name and date, a
 * Current tag, and a trash icon. The icon is disabled with the reason beside it when the database would refuse the
 * delete (comments, a review, the only version). Deleting asks for a plain confirm naming the version and what becomes
 * current, then calls DELETE /api/mixes/:id (#72); the server decides who may. Names, reordering and the make-current
 * star join this dialog with #131 and #248. Opened from the track's ⋯ menu or the version picker through a window
 * event, and rendered by the page outside the player: deleting the newest version remounts the player, not this.
 */
export function ManageVersionsDialog({
  songId,
  title,
  versions,
  currentId,
}: {
  songId: string;
  title: string;
  versions: ManagedVersion[];
  currentId: string | null;
}) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [confirming, setConfirming] = useState<ManagedVersion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const headingId = useId();
  const ordered = newestFirst(versions);

  const open = useCallback(() => {
    setConfirming(null);
    setError(null);
    setNotice(null);
    dialogRef.current?.showModal();
  }, []);

  // The version picker lives in the player, away from this dialog: it asks through a window event.
  useEffect(() => {
    const on = (e: Event) => {
      if ((e as CustomEvent<{ songId: string }>).detail?.songId === songId) open();
    };
    window.addEventListener(MANAGE_VERSIONS_EVENT, on);
    return () => window.removeEventListener(MANAGE_VERSIONS_EVENT, on);
  }, [songId, open]);

  function close() {
    if (!pending) dialogRef.current?.close();
  }

  function remove(v: ManagedVersion) {
    if (pending) return;
    start(async () => {
      setError(null);
      let r: DeleteVersionResult;
      try {
        const res = await fetch(`/api/mixes/${v.id}`, { method: "DELETE", headers: { "content-type": "application/json" } });
        r = (await res.json()) as DeleteVersionResult;
      } catch {
        r = { ok: false, error: "Couldn't reach the server. Try again." };
      }
      if (!r.ok) return setError(r.error);
      setConfirming(null);
      setNotice(
        r.storageFailed
          ? `Deleted v${v.version_number}. Its audio file couldn't be removed from storage yet. Nobody can reach it, and it'll be cleaned up later.`
          : `Deleted v${v.version_number}.`,
      );
      router.refresh();
    });
  }

  const next = confirming ? currentAfterDelete(versions, confirming.id, currentId) : null;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={headingId}
      onCancel={(e) => {
        if (pending) e.preventDefault();
        else if (confirming) {
          e.preventDefault();
          setConfirming(null);
          setError(null);
        }
      }}
      className={cx(
        "m-auto max-w-[calc(100%-2rem)] rounded-card border border-line-strong bg-surface-raised p-5 text-foreground shadow-popover backdrop:bg-scrim max-sm:mb-0 max-sm:w-full max-sm:max-w-full max-sm:rounded-b-none",
        confirming ? "w-[460px]" : "w-[640px]",
      )}
    >
      {confirming ? (
        <div className="flex flex-col gap-3.5">
          <h2 id={headingId} className="text-heading font-semibold">
            Delete v{confirming.version_number}?
          </h2>
          <p className="text-muted">
            Its audio is removed from Mixdown and it leaves the version list for you and your client.{" "}
            {next && (confirming.id === currentId || !versions.some((v) => v.id === currentId)
              ? `v${next.version_number} becomes current.`
              : `v${next.version_number} stays current.`)}{" "}
            This can&apos;t be undone.
          </p>
          <p className="font-mono text-xs break-words text-subtle">
            {confirming.original_filename} · <LocalDate iso={confirming.created_at} /> · no comments, no reviews
          </p>
          {error && <ErrorText>{error}</ErrorText>}
          <div className="flex justify-end gap-3 max-sm:flex-col-reverse">
            <Button
              onClick={() => {
                setConfirming(null);
                setError(null);
              }}
              disabled={pending}
              className="max-sm:w-full"
            >
              Cancel
            </Button>
            <Button variant="danger" onClick={() => remove(confirming)} disabled={pending} className="max-sm:w-full">
              {pending ? "Deleting…" : `Delete v${confirming.version_number}`}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3.5">
          <h2 id={headingId} className="text-heading font-semibold">
            Versions of {title}
          </h2>
          {notice && (
            <p role="status" className="text-sm text-muted">
              {notice}
            </p>
          )}
          <ul aria-label={`Versions of ${title}`} className="overflow-hidden rounded-card border border-line">
            {ordered.map((v) => {
              const why = deleteBlocker(v, versions.length);
              return (
                <li
                  key={v.id}
                  aria-label={`v${v.version_number}`}
                  className="grid grid-cols-[2.5rem_1fr_auto_2.25rem] items-center gap-x-3 border-t border-line px-3 py-2.5 first:border-t-0 max-sm:grid-cols-[2.5rem_1fr_2.25rem]"
                >
                  <span className="font-mono font-medium text-accent-text">v{v.version_number}</span>
                  <span className="min-w-0">
                    <span className="block truncate font-mono text-xs text-subtle">{v.original_filename}</span>
                    <span className="block text-xs text-faint">
                      <LocalDate iso={v.created_at} />
                    </span>
                    <span className="mt-1 flex flex-wrap items-center gap-1.5 sm:hidden">
                      {v.id === currentId && <CurrentTag />}
                      {why && <span className="text-xs text-subtle">{why}</span>}
                    </span>
                  </span>
                  <span className="flex flex-col items-start gap-1 max-sm:hidden">
                    {v.id === currentId && <CurrentTag />}
                    {why && <span className="text-xs text-subtle">{why}</span>}
                  </span>
                  <button
                    type="button"
                    disabled={why !== null || pending}
                    title={why ?? `Delete v${v.version_number}`}
                    aria-label={`Delete v${v.version_number}`}
                    onClick={() => {
                      setNotice(null);
                      setError(null);
                      setConfirming(v);
                    }}
                    className="inline-flex size-8 cursor-pointer items-center justify-center justify-self-end rounded-control text-danger hover:bg-surface hover:ring-1 hover:ring-danger-line hover:ring-inset disabled:cursor-default disabled:text-faint disabled:opacity-60 disabled:hover:bg-transparent disabled:hover:ring-0"
                  >
                    <TrashIcon />
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="border-l-2 border-line-strong pl-2.5 text-sm text-subtle">
            A version can be deleted until someone comments on it or reviews it. To remove one that has, delete the track.
          </p>
          <div className="flex justify-end">
            <Button onClick={close} className="max-sm:w-full">
              Done
            </Button>
          </div>
        </div>
      )}
    </dialog>
  );
}
