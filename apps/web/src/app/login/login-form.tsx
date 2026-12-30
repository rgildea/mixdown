"use client";

import { useActionState } from "react";
import { Alert, Button, Field, Input } from "@/components/ui";
import { useCaptcha } from "@/components/use-captcha";
import { focusOnMount } from "@/components/step-focus";
import { sendMagicLink, type LoginState } from "./actions";

export function LoginForm({ next, captchaKey }: { next?: string; captchaKey: string | null }) {
  const captcha = useCaptcha(captchaKey);
  const [state, action, pending] = useActionState<LoginState, FormData>(
    async (prev, form) => {
      const token = await captcha.check();
      if (token) form.set("captcha", token);
      return sendMagicLink(prev, form);
    },
    { status: "idle" },
  );

  if (state.status === "sent") {
    return (
      <Alert tone="success" tabIndex={-1} ref={focusOnMount}>
        If <strong>{state.email}</strong> has an account, a sign-in link is on its way. Open it on
        any device. On this one, you&apos;ll come back to this page.
      </Alert>
    );
  }

  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="next" value={next ?? ""} />
      <Field label="Email" htmlFor="email" error={state.status === "error" ? state.message : undefined}>
        <Input id="email" name="email" type="email" required autoComplete="email" defaultValue={state.email} />
      </Field>
      <Button type="submit" variant="primary" size="md" busy={pending}>
        {captcha.asking ? "Tick the box to go on" : pending ? "Sending…" : "Send magic link"}
      </Button>
      {captcha.box}
    </form>
  );
}
