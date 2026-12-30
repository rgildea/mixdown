"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState, useTransition } from "react";
import { Button, Dialog, ErrorText, Menu, type DialogHandle } from "@/components/ui";
import { deleteClientAccount } from "@/app/auth/actions";
import { focusHeading } from "@/components/step-focus";
import { createClient } from "@/lib/supabase/client";

/**
 * A signed-in client's name at the end of the header (#434, ADR 0034 points 13 and 24), with Sign out on this device and
 * Delete account. `name` is empty until they comment or review for the first time.
 */
export function ClientMenu({ name, email }: { name: string; email: string }) {
  const dialogRef = useRef<DialogHandle>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleted, setDeleted] = useState(false);
  const [pending, start] = useTransition();
  const titleId = useId();
  const router = useRouter();

  // Ends this browser's session only: the client's other devices stay signed in. A link's landing shows itself to a
  // visitor again, as the home page does; the pages behind a link would only say they aren't available, so those go home.
  async function leave() {
    await createClient().auth.signOut({ scope: "local" });
    if (!location.pathname.startsWith("/s/")) router.push("/");
    router.refresh();
  }

  function remove() {
    if (pending) return;
    start(async () => {
      setError(null);
      try {
        const r = await deleteClientAccount();
        if (r.ok) setDeleted(true);
        else setError(r.error);
      } catch {
        setError("Couldn't reach the server. Try again.");
      }
    });
  }

  return (
    <>
      <Menu
        label={name ? `${name}, your account` : "Account"}
        variant="secondary"
        className="min-w-0"
        trigger={
          <>
            <span className="max-w-32 truncate sm:max-w-56">{name || "Account"}</span>
            <span aria-hidden="true" className="text-xs text-subtle">
              ▾
            </span>
          </>
        }
        heading={
          <div className="flex max-w-64 flex-col">
            {name && <span className="font-medium break-words">{name}</span>}
            <span className="text-xs wrap-anywhere text-subtle">{email}</span>
          </div>
        }
        items={[
          { label: "Sign out on this device", onSelect: () => void leave() },
          {
            label: "Delete account…",
            danger: true,
            onSelect: () => {
              setError(null);
              dialogRef.current?.showModal();
            },
          },
        ]}
      />
      <Dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        busy={pending}
        className="w-[460px]"
        onClose={() => {
          if (deleted) void leave();
        }}
      >
        {deleted ? (
          <div className="flex flex-col gap-3.5">
            <h2 id={titleId} ref={focusHeading} className="text-heading font-semibold">
              Your account is deleted
            </h2>
            <p className="text-sm text-muted">To listen again, open the review link you were sent.</p>
            <Button className="self-end" onClick={() => dialogRef.current?.close()}>
              Done
            </Button>
          </div>
        ) : (
          <form
            className="flex flex-col gap-3.5"
            onSubmit={(e) => {
              e.preventDefault();
              remove();
            }}
          >
            <h2 id={titleId} className="text-heading font-semibold">
              Delete your account?
            </h2>
            <p className="text-sm text-muted">
              Your email address, your access to shared projects and the record of what you played are removed now. You&apos;re
              signed out on every device. This can&apos;t be undone.
            </p>
            <p className="text-sm text-muted">
              Your comments and reviews stay on their projects under the name you gave, and you can&apos;t change them any more.
            </p>
            {error && <ErrorText>{error}</ErrorText>}
            <div className="flex items-center justify-between gap-3 max-sm:flex-col-reverse max-sm:items-stretch">
              <Button variant="link" onClick={() => !pending && dialogRef.current?.close()} disabled={pending}>
                Keep it
              </Button>
              <Button type="submit" variant="danger" busy={pending}>
                {pending ? "Deleting…" : "Delete account"}
              </Button>
            </div>
          </form>
        )}
      </Dialog>
    </>
  );
}
