"use client";

import { useActionState, useId } from "react";
import { Button, ErrorText, Field, Input } from "@/components/ui";
import { MAX_NAME } from "@/lib/comment-rules";
import { MAX_STUDIO_NAME } from "@/lib/profile-rules";
import { acceptTerms, type WelcomeState } from "./actions";

/**
 * The first sign-in step's form (#734, mockup B of #537). `names` holds the saved name and studio name to start from
 * on a first sign-in (studio `undefined` when this engineer isn't the studio's owner), or is null after a Terms bump,
 * which asks for the Terms only. `children` is the Terms block, between the names and the button.
 */
export function WelcomeForm({
  version,
  names,
  children,
}: {
  version: string;
  names: { name: string; studio: string | null | undefined } | null;
  children: React.ReactNode;
}) {
  const [state, action, pending] = useActionState<WelcomeState, FormData>(acceptTerms, {
    error: null,
    name: names?.name ?? "",
    studio: names?.studio ?? "",
  });
  const ids = { names: useId(), name: useId(), nameHint: useId(), studio: useId(), studioHint: useId() };

  return (
    <form action={action} className="flex flex-col gap-7">
      <input type="hidden" name="version" value={version} />
      {names && (
        <section aria-labelledby={ids.names} className="flex flex-col gap-4">
          <div>
            <h2 id={ids.names} className="text-heading font-semibold">
              How clients see you
            </h2>
            <p className="text-sm text-subtle">Both optional. You can change them later in Profile.</p>
          </div>
          <Field label="Your name" htmlFor={ids.name} hint="On your comments, with a Studio tag. Clients never see your email." hintId={ids.nameHint}>
            <Input
              id={ids.name}
              name="displayName"
              defaultValue={state.name}
              key={`n-${state.name}`}
              maxLength={MAX_NAME}
              autoComplete="name"
              aria-describedby={ids.nameHint}
              className="w-full"
            />
          </Field>
          {names.studio !== undefined && (
            <Field
              label="Studio name"
              htmlFor={ids.studio}
              hint="On every review link and email your clients get. Empty, a link says “Mixes have been shared with you”."
              hintId={ids.studioHint}
            >
              <Input
                id={ids.studio}
                name="studioName"
                defaultValue={state.studio}
                key={`s-${state.studio}`}
                placeholder="e.g. Northside Studio"
                maxLength={MAX_STUDIO_NAME}
                autoComplete="organization"
                aria-describedby={ids.studioHint}
                className="w-full"
              />
            </Field>
          )}
        </section>
      )}
      {children}
      <div className="flex flex-col gap-2">
        <Button type="submit" variant="primary" size="lg" disabled={pending} className="w-full">
          {pending ? "Saving…" : "Agree and continue"}
        </Button>
        {state.error && <ErrorText>{state.error}</ErrorText>}
      </div>
    </form>
  );
}
