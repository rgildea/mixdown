"use client";

import { useId, useRef, useState, useTransition } from "react";
import { Button, ErrorText, Tag } from "@/components/ui";
import { LocalDate } from "@/components/local-date";
import { markDeliveryPaid } from "@/app/delivery-actions";

/**
 * The payment block of a Require payment delivery (#94, mockup approved by RG 2026-12-07): waiting for payment with
 * Mark as paid (one click: it can be undone), or paid with Mark as unpaid… behind a confirm. mark_delivery_paid logs
 * each change. A paid delivery carried over from an earlier release says so.
 */
export function DeliveryPayment({
  deliveryId,
  projectTitle,
  client,
  paid,
}: {
  deliveryId: string;
  projectTitle: string;
  /** The client's name from the studio's notes, else "Your client". */
  client: string | null;
  /** null while unpaid. `carried`: paid on an earlier release this one replaced. */
  paid: { at: string; byMe: boolean; carried: boolean } | null;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const titleId = useId();
  const who = client ?? "Your client";

  function save(next: boolean) {
    if (pending) return;
    start(async () => {
      setError(null);
      try {
        const r = await markDeliveryPaid({ deliveryId, paid: next });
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

  if (!paid) {
    return (
      <div
        className="mt-3 flex items-center justify-between gap-3 rounded-control border border-accent-line bg-accent-surface px-4 py-3 max-sm:flex-col max-sm:items-stretch"
        data-testid="delivery-payment"
      >
        <div className="flex flex-col gap-0.5 text-sm">
          <span className="flex items-center gap-2">
            <Tag tone="accent">Waiting for payment</Tag>
          </span>
          <span className="text-muted">
            {who} sees these files locked. Once the money is in (bank transfer, PayPal, cash), mark the delivery paid
            and they unlock on the review link.
          </span>
          {error && <ErrorText>{error}</ErrorText>}
        </div>
        <Button variant="primary" className="shrink-0" onClick={() => save(true)} disabled={pending}>
          {pending ? "Saving…" : "Mark as paid"}
        </Button>
      </div>
    );
  }

  return (
    <>
      <div
        className="mt-3 flex items-center justify-between gap-3 rounded-control border border-line bg-surface-raised px-4 py-3 max-sm:flex-col max-sm:items-start"
        data-testid="delivery-payment"
      >
        <div className="flex flex-col gap-0.5 text-sm">
          <span className="flex flex-wrap items-center gap-2">
            <Tag tone="success">Paid</Tag>
            <span className="text-muted">
              {paid.carried ? "Paid on an earlier release, " : "Marked paid "}
              <LocalDate iso={paid.at} format="dayTime" />
              {paid.byMe ? " by you" : ""}
            </span>
          </span>
          <span className="text-subtle">{who} can download the files from the review link.</span>
        </div>
        <Button
          variant="link"
          onClick={() => {
            setError(null);
            dialogRef.current?.showModal();
          }}
          aria-haspopup="dialog"
        >
          Mark as unpaid…
        </Button>
      </div>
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
            save(false);
          }}
        >
          <h2 id={titleId} className="text-heading font-semibold">
            Mark the delivery of {projectTitle} as unpaid?
          </h2>
          <p className="text-sm text-muted">
            {client ? `${client}'s` : "Your client's"} downloads lock again until you mark it paid. Files already
            downloaded stay with them. The record keeps both changes.
          </p>
          {error && <ErrorText>{error}</ErrorText>}
          <div className="flex items-center justify-between gap-3 max-sm:flex-col-reverse max-sm:items-stretch">
            <Button variant="link" onClick={() => !pending && dialogRef.current?.close()} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" disabled={pending}>
              {pending ? "Saving…" : "Mark as unpaid"}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
