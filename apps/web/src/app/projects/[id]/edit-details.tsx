"use client";

import { useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, ErrorText, Field, Input } from "@/components/ui";
import { StudioOnly } from "@/components/studio-only";

/**
 * "Edit details" on the project page (#199, approved as a modal): title, artist (shown to clients) and client (studio
 * only) in a native dialog over the page, like the delete dialog. Save is the dialog's one primary action; Esc or
 * Cancel closes without saving. Saves with a fetch to PATCH /api/projects/:id (#72); the server decides who may.
 */
export function EditDetails({
  projectId,
  title,
  artist,
  clientName,
}: {
  projectId: string;
  title: string;
  artist: string | null;
  clientName: string | null;
}) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [form, setForm] = useState({ title, artist: artist ?? "", clientName: clientName ?? "" });
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ids = { heading: useId(), title: useId(), artist: useId(), client: useId() };

  function open() {
    setForm({ title, artist: artist ?? "", clientName: clientName ?? "" });
    setError(null);
    dialogRef.current?.showModal();
  }

  function save() {
    if (pending) return;
    start(async () => {
      setError(null);
      try {
        const res = await fetch(`/api/projects/${projectId}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(form),
        });
        const r = (await res.json()) as { ok: true } | { ok: false; error: string };
        if (!r.ok) return setError(r.error);
        dialogRef.current?.close();
        router.refresh();
      } catch {
        setError("Couldn't reach the server. Try again.");
      }
    });
  }

  return (
    <>
      <Button variant="link" onClick={open}>
        Edit details
      </Button>
      <dialog
        ref={dialogRef}
        aria-labelledby={ids.heading}
        onCancel={(e) => {
          if (pending) e.preventDefault();
        }}
        className="m-auto w-[480px] max-w-[calc(100%-2rem)] rounded-card border border-line-strong bg-surface-raised p-5 text-foreground shadow-popover backdrop:bg-scrim max-sm:mb-0 max-sm:w-full max-sm:max-w-full max-sm:rounded-b-none"
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <h2 id={ids.heading} className="text-heading font-semibold">
            Edit details
          </h2>
          <fieldset disabled={pending} className="flex flex-col gap-4">
            <Field label="Title" htmlFor={ids.title}>
              <Input id={ids.title} required maxLength={200} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </Field>
            <Field label="Artist" htmlFor={ids.artist} optional hint="Shown to your client. Leave empty for no artist line.">
              <Input id={ids.artist} maxLength={200} value={form.artist} onChange={(e) => setForm({ ...form, artist: e.target.value })} />
            </Field>
            <Field label={<>Client <StudioOnly /></>} htmlFor={ids.client} optional hint="For your studio only. Clients never see it.">
              <Input id={ids.client} maxLength={200} value={form.clientName} onChange={(e) => setForm({ ...form, clientName: e.target.value })} />
            </Field>
          </fieldset>
          {error && <ErrorText>{error}</ErrorText>}
          <div className="flex justify-end gap-3 max-sm:flex-col-reverse">
            <Button onClick={() => !pending && dialogRef.current?.close()} disabled={pending} className="max-sm:w-full">
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={pending} className="max-sm:w-full">
              {pending ? "Saving…" : "Save"}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
