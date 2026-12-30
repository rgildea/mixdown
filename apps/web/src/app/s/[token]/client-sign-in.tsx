"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition, type ReactNode } from "react";
import { BusyActions } from "@/components/busy-block";
import { focusHeading, focusOnMount } from "@/components/step-focus";
import { useCaptcha } from "@/components/use-captcha";
import { useRefocusOnError } from "@/components/use-refocus-on-error";
import { Alert, Button, Field, Input } from "@/components/ui";
import { CLIENT_SIGN_IN_PATH, parseCode, readPendingCode, sendCodeError, typeCodeError, type PendingCode } from "@/lib/client-code-rules";
import { createClient } from "@/lib/supabase/client";
import { ensureSession, finishGuestHandoff, startGuestHandoff } from "./guest-session";

// The code we're waiting for, so the page is still on that step when a phone drops it while the client is in the mail
// app (#434). Per tab, and gone once the code is typed or no longer works.
const PENDING_KEY = "mixdown-code";
function readPending(): PendingCode | null {
  try {
    return readPendingCode(sessionStorage.getItem(PENDING_KEY), Date.now());
  } catch {
    return null;
  }
}
function keepPending(pending: PendingCode | null) {
  try {
    if (pending) sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
    else sessionStorage.removeItem(PENDING_KEY);
  } catch {
    // No storage (a private window, say): the step just doesn't survive a reload.
  }
}

/**
 * A link's landing with the way into a client account under its button (ADR 0034 points 5 to 9 and 12): type an address,
 * then the code we email. `children` is the landing down to its main button and `terms` the line below it. The two steps
 * take the landing's place on the same page, and typing the code re-renders it as that client.
 * `canSignIn`: false once someone is signed in, when it only shows the landing.
 */
export function ClientSignIn({
  canSignIn,
  captchaKey,
  terms,
  children,
}: {
  canSignIn: boolean;
  captchaKey: string | null;
  terms: ReactNode;
  children: ReactNode;
}) {
  const router = useRouter();
  const captcha = useCaptcha(captchaKey);
  const [step, setStep] = useState<"landing" | "email" | "code">("landing");
  const [email, setEmail] = useState("");
  const [pendingCode, setPendingCode] = useState<PendingCode | null>(null);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sentAgain, setSentAgain] = useState(false);
  // Signed in, but the guest's work hasn't come along yet: the secret that brings it (#978).
  const [handoff, setHandoff] = useState<string | null>(null);
  const [doing, setDoing] = useState("");
  const [busy, start] = useTransition();
  const fieldRef = useRefocusOnError(error, busy);
  const landingRef = useRef<HTMLDivElement>(null);
  const fieldId = useId();

  /* eslint-disable react-hooks/set-state-in-effect -- sessionStorage only exists after hydration, and the session changes outside this component. */
  useEffect(() => {
    if (!canSignIn) {
      // Signed in: the steps are over, so signing out again shows the landing and not the used code's field.
      keepPending(null);
      setPendingCode(null);
      setTyped("");
      setHandoff(null);
      setStep("landing");
      return;
    }
    const pending = readPending();
    if (!pending) return;
    setPendingCode(pending);
    setEmail(pending.email);
    setStep("code");
  }, [canSignIn]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // Signed in here, or signed out from the menu: what had the focus is gone, so it goes to the landing's heading.
  const steps = canSignIn && step !== "landing";
  const before = useRef({ steps, canSignIn });
  useEffect(() => {
    if ((before.current.steps && !steps) || (canSignIn && !before.current.canSignIn)) {
      focusHeading(landingRef.current?.querySelector("h1") ?? null);
    }
    before.current = { steps, canSignIn };
  }, [steps, canSignIn]);

  function goTo(next: "landing" | "email") {
    keepPending(null);
    setPendingCode(null);
    setTyped("");
    setError(null);
    setSentAgain(false);
    setStep(next);
  }

  /** Emails a code to `address`: to sign in when it has an account, else to register this browser's guest (point 7). */
  function sendCode(address: string, again: boolean) {
    if (busy) return;
    setDoing(again ? "Sending a new code…" : "Sending the code…");
    start(async () => {
      setError(null);
      setSentAgain(false);
      try {
        const supabase = createClient();
        const emailRedirectTo = `${location.origin}${CLIENT_SIGN_IN_PATH}`;
        let type: PendingCode["type"] = "email";
        let { error: failed } = await supabase.auth.signInWithOtp({
          email: address,
          options: { shouldCreateUser: false, emailRedirectTo, captchaToken: await captcha.check() },
        });
        // No account has this address. A guest exists only from here on, so signing in never leaves an empty one behind.
        if (failed?.code === "otp_disabled") {
          const noSession = await ensureSession(supabase, captcha.check);
          if (noSession) {
            setError(noSession);
            return;
          }
          type = "email_change";
          ({ error: failed } = await supabase.auth.updateUser({ email: address }, { emailRedirectTo }));
        }
        if (failed) {
          console.warn("client code:", failed.status, failed.code);
          setError(sendCodeError(failed));
          return;
        }
        const pending: PendingCode = { email: address, type, sentAt: Date.now() };
        keepPending(pending);
        setPendingCode(pending);
        setTyped("");
        setSentAgain(again);
        setStep("code");
      } catch {
        setError("Couldn't reach the server. Try again.");
      }
    });
  }

  function typeCode(pending: PendingCode) {
    if (busy) return;
    const token = parseCode(typed);
    if (!token) {
      setError("Type the 8 digits from the email.");
      return;
    }
    setDoing("Signing in…");
    start(async () => {
      setError(null);
      setSentAgain(false);
      try {
        const supabase = createClient();
        // Before the sign-in replaces the guest's session. Registering keeps the same user, so there is nothing to bring.
        const secret = pending.type === "email" ? await startGuestHandoff(supabase) : null;
        const { error: failed } = await supabase.auth.verifyOtp({ email: pending.email, token, type: pending.type });
        if (failed) {
          console.warn("client code:", failed.status, failed.code);
          setError(typeCodeError(failed));
          return;
        }
        keepPending(null);
        if (secret && !(await finishGuestHandoff(supabase, secret))) {
          setHandoff(secret);
          return;
        }
        showSignedIn();
      } catch {
        setError("Couldn't reach the server. Try again.");
      }
    });
  }

  /** The same page, now as this client. The steps stay, busy, until it is here. */
  function showSignedIn() {
    start(() => router.refresh());
  }

  function bringAlong(secret: string) {
    if (busy) return;
    setDoing("Bringing your comments…");
    start(async () => {
      setError(null);
      if (await finishGuestHandoff(createClient(), secret)) showSignedIn();
      else setError("That didn't work. Check your connection and try again.");
    });
  }

  if (!steps) {
    return (
      <>
        <div ref={landingRef} className="contents">
          {children}
        </div>
        {canSignIn && (
          <p className="text-sm text-muted">
            Been here on another device?{" "}
            <Button variant="link" size="sm" onClick={() => goTo("email")}>
              Sign in
            </Button>
          </p>
        )}
        {terms}
      </>
    );
  }

  const busyStep = busy ? { label: captcha.asking ? "Tick the box to go on" : doing } : null;
  const form = "flex w-full max-w-80 flex-col gap-3 text-left";
  if (handoff) {
    return (
      <>
        <h1 ref={focusHeading} className="text-title font-semibold text-balance">
          You&apos;re signed in
        </h1>
        <p className="text-balance text-muted">We couldn&apos;t bring along what you did here before you signed in, like your comments.</p>
        {error && <Alert tone="danger">{error}</Alert>}
        <BusyActions step={busyStep} className="w-full max-w-80">
          <Button variant="primary" size="md" className="w-full" onClick={() => bringAlong(handoff)}>
            Try again
          </Button>
        </BusyActions>
        <Button variant="link" size="sm" busy={busy} onClick={showSignedIn}>
          Go on without it
        </Button>
        {terms}
      </>
    );
  }
  return (
    <>
      <h1 className="text-title font-semibold text-balance">{step === "code" ? "Type the code we sent" : "Sign in to Mixdown"}</h1>
      {step === "code" && pendingCode ? (
        <>
          <p className="text-balance text-muted">
            It went to <span className="font-medium break-words text-foreground">{pendingCode.email}</span> and works for an hour.
          </p>
          <form
            noValidate
            className={form}
            onSubmit={(e) => {
              e.preventDefault();
              typeCode(pendingCode);
            }}
          >
            <Field label="Code" htmlFor={fieldId} error={error}>
              <Input
                key="code"
                ref={(el) => {
                  fieldRef.current = el;
                }}
                autoFocus
                id={fieldId}
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                spellCheck={false}
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                busy={busy}
                aria-invalid={error ? true : undefined}
                className="font-mono tracking-[0.2em]"
              />
            </Field>
            <BusyActions step={busyStep}>
              <Button type="submit" variant="primary" size="md" className="w-full">
                Sign in
              </Button>
            </BusyActions>
          </form>
          {sentAgain && (
            <p role="status" tabIndex={-1} ref={focusOnMount} className="text-sm text-muted">
              We sent a new code. The one before no longer works.
            </p>
          )}
          <p className="text-sm text-muted">
            No email? Check spam, or{" "}
            <Button variant="link" size="sm" busy={busy} onClick={() => sendCode(pendingCode.email, true)}>
              send a new code
            </Button>
            .{" "}
            <Button variant="link" size="sm" busy={busy} onClick={() => goTo("email")}>
              Change address
            </Button>
          </p>
        </>
      ) : (
        <>
          <p className="text-balance text-muted">We&apos;ll email you a code. There&apos;s no password.</p>
          <form
            className={form}
            onSubmit={(e) => {
              e.preventDefault();
              sendCode(email.trim(), false);
            }}
          >
            <Field label="Your email" htmlFor={fieldId} error={error}>
              <Input
                key="email"
                ref={(el) => {
                  fieldRef.current = el;
                }}
                autoFocus
                id={fieldId}
                name="email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                busy={busy}
                aria-invalid={error ? true : undefined}
              />
            </Field>
            <BusyActions step={busyStep}>
              <Button type="submit" variant="primary" size="md" className="w-full">
                Email me a code
              </Button>
            </BusyActions>
          </form>
          <Button variant="link" size="sm" busy={busy} onClick={() => goTo("landing")}>
            Listen without signing in
          </Button>
        </>
      )}
      {captcha.box}
      {terms}
    </>
  );
}
