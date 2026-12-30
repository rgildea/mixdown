"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { isAuthApiError, isAuthSessionMissingError } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { Button, ErrorText, Input } from "@/components/ui";
import { BusyActions, type BusyStep } from "@/components/busy-block";
import { useCaptcha } from "@/components/use-captcha";
import { useRefocusOnError } from "@/components/use-refocus-on-error";
import { redeemSharedVersion } from "./actions";

/**
 * Listen on a link's landing. With `password` (#428, mockups C1 to C3 of the #538 flow review) a Password field sits
 * above it and goes with the same click; a wrong one, or too many on this link, says so under the field.
 */
export function OpenButton({
  token,
  label = "Listen",
  password = false,
  studio = null,
  captchaKey,
}: {
  token: string;
  label?: string;
  password?: boolean;
  studio?: string | null;
  captchaKey: string | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const captcha = useCaptcha(captchaKey);
  const step: BusyStep | null = pending ? { label: captcha.asking ? "Tick the box to go on" : "Opening the mixes…" } : null;
  const [typed, setTyped] = useState("");
  const fieldId = useId();
  const errorId = useId();
  // A refusal puts focus back in the field, so the next try can be typed without hunting for it.
  const fieldRef = useRefocusOnError(error, pending);

  // An empty field still goes to the server: it lets in a studio member, or a client who already typed the current
  // password in this browser, without one (Claude review of #642). Only its refusal asks for the password.
  function open(typed = "") {
    start(async () => {
      setError(null);
      try {
        // Sign in anonymously IN THE BROWSER, only if there's no valid session yet, so the rate limit
        // is per visitor. The session cookie is then sent with the Server Action below.
        // getUser() checks the session with Supabase (getSession() only reads the cookie). Only a
        // definite "no session" or "this session/user is gone" (401/403, e.g. its anonymous user was
        // cleaned up) replaces the session. Any other error (offline, 5xx, 429) keeps it: dropping it
        // would lose the client's earlier grants, or log an engineer out over a network blip.
        const supabase = createClient();
        const { data, error: userError } = await supabase.auth.getUser();
        if (!data.user) {
          const noSession = !userError || isAuthSessionMissingError(userError);
          const deadSession =
            isAuthApiError(userError) && (userError.status === 401 || userError.status === 403);
          if (!noSession && !deadSession) {
            setError("Couldn't reach the server. Try again.");
            return;
          }
          if (deadSession) await supabase.auth.signOut({ scope: "local" });
          const { error: signInError } = await supabase.auth.signInAnonymously({
            options: { captchaToken: await captcha.check() },
          });
          if (signInError) {
            setError(
              signInError.status === 429
                ? "Too many listening sessions were started from your network. Try again in a few minutes."
                : signInError.code === "captcha_failed"
                  ? "We couldn't check your browser. Turn off any ad or content blocker for this page and try again, or open the link in another browser."
                  : "Couldn't start your listening session. Try again.",
            );
            return;
          }
        }
        const r = await redeemSharedVersion(token, password ? typed : undefined);
        if ("projectId" in r) router.push(`/review/${r.projectId}`);
        else if ("error" in r) setError(r.error);
        else if (r.refused === "wait")
          setError(`Too many wrong passwords on this link. Try again in ${r.minutes} minute${r.minutes === 1 ? "" : "s"}.`);
        else if (!typed) setError("Type the password.");
        else setError(`That isn't the password. Check it with ${studio ?? "the studio"}.`);
      } catch {
        setError("Couldn't reach the server. Try again.");
      }
    });
  }

  if (password) {
    return (
      <form
        className="flex w-full max-w-80 flex-col gap-3 text-left"
        // An action, not onSubmit (#998): a slow phone shows this page before React runs on it. React holds a form
        // action's early submit and runs it once it's ready; with onSubmit the browser would send the form itself, with
        // the password in the address. And the password comes from the field, as state never hears early typing.
        action={(form) => {
          const password = String(form.get("password"));
          setTyped(password);
          open(password);
        }}
      >
        {/* Password managers key a saved password by site and username, and every link shares one site: without a
            username a second link's password overwrites the first (Ryan's 1Password check, #690). This one names the
            link, so each gets its own entry. Out of sight and the tab order, but still filled in for the manager. */}
        <input
          type="text"
          name="username"
          autoComplete="username"
          value={`${studio ?? "Review link"} · ${token.slice(0, 8)}`}
          readOnly
          tabIndex={-1}
          aria-hidden
          className="sr-only"
        />
        <div className="flex flex-col gap-1.5">
          <label htmlFor={fieldId} className="text-sm font-medium">
            Password
          </label>
          <Input
            ref={fieldRef}
            id={fieldId}
            type="password"
            name="password"
            // React resets a form after its action: to what was typed, so a refused password can be corrected.
            defaultValue={typed}
            autoComplete="current-password"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            busy={pending}
            className="w-full"
          />
          {error && (
            <div id={errorId}>
              <ErrorText>{error}</ErrorText>
            </div>
          )}
        </div>
        <BusyActions step={step} size="lg">
          <Button type="submit" variant="primary" size="lg" className="w-full">
            {label}
          </Button>
        </BusyActions>
        {captcha.box}
      </form>
    );
  }

  return (
    <div className="flex w-full flex-col items-center gap-3">
      <BusyActions step={step} size="lg" className="w-full max-w-80">
        <Button variant="primary" size="lg" onClick={() => open()} className="self-center">
          {label}
        </Button>
      </BusyActions>
      {captcha.box}
      {error && <ErrorText>{error}</ErrorText>}
    </div>
  );
}
