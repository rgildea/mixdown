"use client";

import { forwardRef, useId, useImperativeHandle, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, ErrorText } from "@/components/ui";
import type { ReviewResult } from "@/lib/reviews";

export type WithdrawApprovalHandle = { open: (approval: { id: string; name: string }) => void };

/**
 * Withdraw one approval at the client's request (ADR 0020, #178), from a track's ⋯ menu on the project page. The
 * approval stays in the record and the withdrawal is logged as the member's (withdraw_approval decides who may).
 */
export const WithdrawApprovalDialog = forwardRef<WithdrawApprovalHandle, { projectId: string; title: string }>(
  function WithdrawApprovalDialog({ projectId, title }, ref) {
    const router = useRouter();
    const dialogRef = useRef<HTMLDialogElement>(null);
    const [approval, setApproval] = useState<{ id: string; name: string } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [pending, start] = useTransition();
    const titleId = useId();

    useImperativeHandle(ref, () => ({
      open(a) {
        setApproval(a);
        setError(null);
        dialogRef.current?.showModal();
      },
    }));

    function withdraw() {
      if (!approval || pending) return;
      start(async () => {
        setError(null);
        try {
          const res = await fetch(`/api/projects/${projectId}/review/withdraw`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ actionId: approval.id }),
          });
          const r = (await res.json().catch(() => null)) as ReviewResult | null;
          if (!r?.ok) {
            setError(r && !r.ok ? r.error : "Couldn't withdraw. Try again.");
            return;
          }
          dialogRef.current?.close();
          router.refresh();
        } catch {
          setError("Couldn't reach the server. Try again.");
        }
      });
    }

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
            withdraw();
          }}
        >
          <h2 id={titleId} className="text-heading font-semibold">
            Withdraw {approval?.name}&apos;s approval of {title}?
          </h2>
          <p className="text-sm text-muted">
            Do this when your client asks. If no other approval of this version remains, {title} goes back to In review.
            The approval stays in the record, with the withdrawal logged as yours.
          </p>
          {error && <ErrorText>{error}</ErrorText>}
          <div className="flex items-center justify-between gap-3 max-sm:flex-col-reverse max-sm:items-stretch">
            <Button variant="link" onClick={() => !pending && dialogRef.current?.close()} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" disabled={pending}>
              {pending ? "Withdrawing…" : "Withdraw approval"}
            </Button>
          </div>
        </form>
      </dialog>
    );
  },
);
