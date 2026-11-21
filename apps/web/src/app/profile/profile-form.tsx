"use client";

import { useActionState, useId } from "react";
import { Button, ErrorText, Field, Input } from "@/components/ui";
import { MAX_NAME } from "@/lib/comment-rules";
import { saveProfile, type SaveProfileState } from "./actions";

export function ProfileForm({ name }: { name: string }) {
  const [state, action, pending] = useActionState<SaveProfileState, FormData>(saveProfile, {
    ok: true,
    message: null,
    name,
  });
  const ids = { name: useId(), hint: useId() };

  return (
    <form action={action} className="flex flex-col gap-4">
      <Field
        label="Display name"
        htmlFor={ids.name}
        hint="Shown on your comments, with a Studio tag. Clients never see your email."
        hintId={ids.hint}
      >
        <Input
          id={ids.name}
          name="displayName"
          defaultValue={state.name}
          key={state.name}
          required
          maxLength={MAX_NAME}
          autoComplete="name"
          aria-describedby={ids.hint}
          className="w-full max-w-xs"
        />
      </Field>
      <div className="flex items-center gap-3">
        <Button type="submit" variant="primary" disabled={pending}>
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
      {!name && !state.message && (
        <p className="text-sm text-subtle">You haven&apos;t set a name yet. You&apos;ll also be asked the first time you comment.</p>
      )}
    </form>
  );
}
