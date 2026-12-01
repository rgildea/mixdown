"use client";

import { useActionState, useId } from "react";
import { Button, ErrorText, Field, Input } from "@/components/ui";
import { MAX_STUDIO_NAME } from "@/lib/profile-rules";
import { saveStudioName, type SaveStudioState } from "./actions";

/**
 * The studio name clients see (#80, mockup A): its own card on Profile with its own Save, secondary because the display
 * name's Save is the page's primary. Empty means no name: clients then see no studio line.
 */
export function StudioForm({ name }: { name: string | null }) {
  const [state, action, pending] = useActionState<SaveStudioState, FormData>(saveStudioName, {
    ok: true,
    message: null,
    name: name ?? "",
  });
  const ids = { name: useId(), hint: useId() };

  return (
    <form action={action} className="flex flex-col gap-4">
      <Field
        label="Studio name"
        htmlFor={ids.name}
        hint="Shown to clients on every review link, and later in the emails they get. Leave it empty to show no studio name."
        hintId={ids.hint}
      >
        <Input
          id={ids.name}
          name="studioName"
          defaultValue={state.name}
          key={state.name}
          maxLength={MAX_STUDIO_NAME}
          autoComplete="organization"
          aria-describedby={ids.hint}
          className="w-full max-w-xs"
        />
      </Field>
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
        {state.message &&
          (state.ok ? (
            <p role="status" className="text-sm text-subtle">
              {state.message}
            </p>
          ) : (
            <ErrorText>{state.message}</ErrorText>
          ))}
      </div>
    </form>
  );
}
