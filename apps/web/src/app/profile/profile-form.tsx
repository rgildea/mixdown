"use client";

import { useActionState, useId } from "react";
import { Button, ErrorText, Field, Input } from "@/components/ui";
import { MAX_NAME } from "@/lib/comment-rules";
import { MAX_STUDIO_NAME } from "@/lib/profile-rules";
import { saveProfile, type SaveProfileState } from "./actions";

/**
 * Profile's one form (#700, S17): the engineer's display name (ADR 0011, #70) and, for the studio's owner, the studio
 * name clients see (#80), saved together by one Save. An empty studio name means clients see no studio line.
 */
export function ProfileForm({ name, studio }: { name: string; studio: string | null | undefined }) {
  const [state, action, pending] = useActionState<SaveProfileState, FormData>(saveProfile, {
    ok: true,
    message: null,
    name,
    studio: studio ?? "",
  });
  const ids = { name: useId(), hint: useId(), studio: useId(), studioHint: useId() };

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
      {!name && !state.message && (
        <p className="-mt-2 text-sm text-subtle">You haven&apos;t set a name yet. You&apos;ll also be asked the first time you comment.</p>
      )}
      {/* Only the studio's owner names it (ADR 0012); `undefined` means this member isn't the owner. */}
      {studio !== undefined && (
        <Field
          label="Studio name"
          htmlFor={ids.studio}
          hint="Shown to clients on every review link and in the emails they get. Leave it empty to show no studio name."
          hintId={ids.studioHint}
        >
          <Input
            id={ids.studio}
            name="studioName"
            defaultValue={state.studio}
            key={state.studio}
            maxLength={MAX_STUDIO_NAME}
            autoComplete="organization"
            aria-describedby={ids.studioHint}
            className="w-full max-w-xs"
          />
        </Field>
      )}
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
    </form>
  );
}
