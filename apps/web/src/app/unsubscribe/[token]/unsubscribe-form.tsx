"use client";

import { useActionState } from "react";
import { Alert, Button, ErrorText } from "@/components/ui";
import { unsubscribe, type UnsubscribeState } from "./actions";

/** The Unsubscribe button and its outcome (mockup 262-unsub). */
export function UnsubscribeForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState<UnsubscribeState, FormData>(unsubscribe.bind(null, token), { done: false, error: null });
  if (state.done) {
    return (
      <Alert tone="success">
        <b className="font-medium">You&apos;re unsubscribed.</b> Your review link still works; you can ask for emails again on it.
      </Alert>
    );
  }
  return (
    <form action={action} className="flex flex-col items-center gap-2">
      <Button type="submit" variant="primary" size="lg" disabled={pending}>
        {pending ? "Unsubscribing…" : "Unsubscribe"}
      </Button>
      {state.error && <ErrorText>{state.error}</ErrorText>}
    </form>
  );
}
