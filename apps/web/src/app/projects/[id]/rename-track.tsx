import "client-only";

import { forwardRef, useId, useImperativeHandle, useRef, useState, useTransition } from "react";
import { Button, ErrorText, Input } from "@/components/ui";
import { renameTrack } from "@/app/project-actions";
import { parseTitle, TEXT_MAX } from "@/lib/project-rules";

export type RenameTrackHandle = { open: () => void };

/**
 * Rename a single from its ⋯ menu in the player (#466): a single whose title is the project's has no heading row, so no
 * pencil. A Server Action that refreshes the page (ADR 0022), the same one the pencil uses.
 */
export const RenameTrackDialog = forwardRef<RenameTrackHandle, { trackId: string; title: string }>(
  function RenameTrackDialog({ trackId, title }, ref) {
    const dialogRef = useRef<HTMLDialogElement>(null);
    const [draft, setDraft] = useState(title);
    const [error, setError] = useState<string | null>(null);
    const [pending, start] = useTransition();
    const titleId = useId();
    const fieldId = useId();

    useImperativeHandle(ref, () => ({
      open() {
        setDraft(title);
        setError(null);
        dialogRef.current?.showModal();
      },
    }));

    function save() {
      if (pending) return;
      const parsed = parseTitle(draft, "Track title");
      if (!parsed.ok) return setError(parsed.error);
      if (parsed.value === title) return dialogRef.current?.close();
      start(async () => {
        setError(null);
        const r = await renameTrack({ trackId, title: parsed.value }).catch(() => ({ ok: false as const, error: "Couldn't reach the server. Try again." }));
        if (!r.ok) setError(r.error);
        else dialogRef.current?.close();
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
            save();
          }}
        >
          <h2 id={titleId} className="text-heading font-semibold">
            Rename track
          </h2>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={fieldId} className="text-sm font-medium">
              Track title
            </label>
            <Input id={fieldId} value={draft} maxLength={TEXT_MAX} onChange={(e) => setDraft(e.target.value)} autoComplete="off" />
          </div>
          {error && <ErrorText>{error}</ErrorText>}
          <div className="flex items-center justify-between gap-3 max-sm:flex-col-reverse max-sm:items-stretch">
            <Button variant="link" onClick={() => !pending && dialogRef.current?.close()} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={pending}>
              {pending ? "Saving…" : "Save"}
            </Button>
          </div>
        </form>
      </dialog>
    );
  },
);
