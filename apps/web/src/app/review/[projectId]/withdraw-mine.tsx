"use client";

import { useId, useRef, useState, useTransition } from "react";
import { Button, ErrorText } from "@/components/ui";
import { withdrawApproval } from "@/app/review-actions";

/**
 * Withdraw the client's own approval of a track's current version (ADR 0020, #774): asks first, as the studio's
 * Withdraw does (#178), since it is sent at once rather than with Submit review. The approval stays in the record.
 */
export function WithdrawMine({ actionId, title, versionNumber }: { actionId: string; title: string; versionNumber: number | null }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const titleId = useId();

  function withdraw() {
    if (pending) return;
    start(async () => {
      setError(null);
      try {
        const r = await withdrawApproval(actionId);
        if (!r.ok) {
          setError(r.error);
          return;
        }
        dialogRef.current?.close();
      } catch {
        setError("Couldn't reach the server. Try again.");
      }
    });
  }

  return (
    <>
      <Button
        variant="danger-link"
        size="sm"
        className="py-1"
        onClick={() => {
          setError(null);
          dialogRef.current?.showModal();
        }}
      >
        Withdraw
      </Button>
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
            withdraw();
          }}
        >
          <h2 id={titleId} className="text-heading font-semibold">
            Withdraw your approval of {title}
            {versionNumber !== null && ` v${versionNumber}`}?
          </h2>
          <p className="text-sm text-muted">
            This happens now, not when you submit. The studio sees it was withdrawn, and the approval stays in the record. You
            can approve or request changes again in your review.
          </p>
          {error && <ErrorText>{error}</ErrorText>}
          <div className="flex items-center justify-between gap-3 max-sm:flex-col-reverse max-sm:items-stretch">
            <Button variant="link" onClick={() => !pending && dialogRef.current?.close()} disabled={pending}>
              Keep it
            </Button>
            <Button type="submit" variant="danger" disabled={pending}>
              {pending ? "Withdrawing…" : "Withdraw approval"}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
