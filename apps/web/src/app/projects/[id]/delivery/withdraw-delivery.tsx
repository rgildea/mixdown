"use client";

import { useId, useRef, useState, useTransition } from "react";
import { Button, ErrorText } from "@/components/ui";
import { withdrawDelivery } from "@/app/delivery-actions";

/** Withdraw… on the delivery page (#103): a confirm dialog; withdraw_delivery logs who and when, and it's never undone. */
export function WithdrawDelivery({ deliveryId, projectTitle }: { deliveryId: string; projectTitle: string }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const titleId = useId();

  function withdraw() {
    if (pending) return;
    start(async () => {
      setError(null);
      try {
        const r = await withdrawDelivery({ deliveryId });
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
        onClick={() => {
          setError(null);
          dialogRef.current?.showModal();
        }}
        aria-haspopup="dialog"
      >
        Withdraw…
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
            Withdraw the delivery of {projectTitle}?
          </h2>
          <p className="text-sm text-muted">
            New downloads stop at once. Files already downloaded can&apos;t be recalled. The record keeps the release and
            the withdrawal, and you can release again any time.
          </p>
          {error && <ErrorText>{error}</ErrorText>}
          <div className="flex items-center justify-between gap-3 max-sm:flex-col-reverse max-sm:items-stretch">
            <Button variant="link" onClick={() => !pending && dialogRef.current?.close()} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" disabled={pending}>
              {pending ? "Withdrawing…" : "Withdraw delivery"}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
