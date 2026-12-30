import "client-only";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState, useTransition, type ReactNode, type Ref } from "react";
import { BusyActions } from "@/components/busy-block";
import { focusHeading, focusOnMount } from "@/components/step-focus";
import { useCaptcha } from "@/components/use-captcha";
import { useRefocusOnError } from "@/components/use-refocus-on-error";
import { Alert, Button, cx, ErrorText, Input } from "@/components/ui";
import { CLIENT_SIGN_IN_PATH, parseCode, readPendingCode, sendCodeError, typeCodeError, type PendingCode } from "@/lib/client-code-rules";
import { createClient } from "@/lib/supabase/client";
import { setVersionEmail } from "@/app/review-actions";
import { ensureSession, finishGuestHandoff, startGuestHandoff } from "@/app/s/[token]/guest-session";

// The code we're waiting for, so the page is still on that step when a phone drops it while the client is in the mail
// app (#434). Per tab, and gone once the code is typed or no longer works.
const PENDING_KEY = "mixdown-code";
/** The code this tab is waiting for, or null. */
export function readPending(): PendingCode | null {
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

/** Signed in, but the guest's work hasn't come along: `late` once its secret can't bring it any more (#1008). */
type Behind = { secret: string; late: boolean; pending: PendingCode };

/**
 * Registering or signing in with an emailed code (ADR 0034 points 5 to 7, 12 and 14), for `SignInSteps` to show: a link's
 * landing (#434), the card after a review and the dialog at the name field (#1008) share it. Typing the code brings along
 * what this browser did as a guest, turns on the emails ticked on the card (for its project, wherever the code is typed),
 * then re-renders the page as that client; it stays busy until then. `onSignedIn` gets why those emails couldn't be turned on.
 * `canSignIn`: false once someone is signed in, which puts the steps back at the start.
 */
export function useCodeSignIn({
  canSignIn,
  captchaKey,
  onSignedIn,
}: {
  canSignIn: boolean;
  captchaKey: string | null;
  onSignedIn?: (emailError: string | null) => void;
}) {
  const router = useRouter();
  const captcha = useCaptcha(captchaKey);
  const [email, setEmail] = useState("");
  const [pendingCode, setPendingCode] = useState<PendingCode | null>(null);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sentAgain, setSentAgain] = useState(false);
  const [behind, setBehind] = useState<Behind | null>(null);
  // The client moved between the steps here, so the next one's field takes the focus.
  const [moved, setMoved] = useState(false);
  const [doing, setDoing] = useState("");
  const [busy, start] = useTransition();

  /* eslint-disable react-hooks/set-state-in-effect -- sessionStorage only exists after hydration, and the session changes outside this component. */
  useEffect(() => {
    if (!canSignIn) {
      // Signed in: the steps are over, so signing out again starts afresh and not at the used code's field.
      keepPending(null);
      setPendingCode(null);
      setTyped("");
      setBehind(null);
      return;
    }
    const pending = readPending();
    if (!pending) return;
    setPendingCode(pending);
    setEmail(pending.email);
  }, [canSignIn]);
  /* eslint-enable react-hooks/set-state-in-effect */

  /** Back to typing an address. */
  function restart() {
    keepPending(null);
    setPendingCode(null);
    setTyped("");
    setError(null);
    setSentAgain(false);
    setMoved(true);
  }

  /** Emails a code to `address`: to sign in when it has an account, else to register this browser's guest (point 7). */
  function sendCode(address: string, again: boolean, offer?: PendingCode["offer"]) {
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
        const pending: PendingCode = { email: address, type, sentAt: Date.now(), ...(offer && { offer }) };
        keepPending(pending);
        setPendingCode(pending);
        setTyped("");
        setSentAgain(again);
        setMoved(true);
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
        const brought = secret ? await finishGuestHandoff(supabase, secret) : "done";
        if (secret && brought !== "done") {
          setBehind({ secret, late: brought === "late", pending });
          return;
        }
        await showSignedIn(pending);
      } catch {
        setError("Couldn't reach the server. Try again.");
      }
    });
  }

  /** The same page, now as this client. The steps stay, busy, until it is here. */
  async function showSignedIn({ email, offer }: PendingCode) {
    const saved = offer?.updates
      ? await setVersionEmail({ projectId: offer.projectId, email }).catch(() => ({ ok: false as const, error: "Couldn't reach the server." }))
      : null;
    onSignedIn?.(saved && !saved.ok ? saved.error : null);
    start(() => router.refresh());
  }

  function goOn({ pending }: Behind) {
    if (busy) return;
    setDoing("Signing in…");
    start(() => showSignedIn(pending));
  }

  function bringAlong(b: Behind) {
    if (busy) return;
    setDoing("Bringing your comments…");
    start(async () => {
      setError(null);
      const brought = await finishGuestHandoff(createClient(), b.secret);
      if (brought === "done") await showSignedIn(b.pending);
      else if (brought === "late") setBehind({ ...b, late: true });
      else setError("That didn't work. Check your connection and try again.");
    });
  }

  return {
    email, setEmail, pendingCode, typed, setTyped, error, sentAgain, behind, moved, busy, captcha,
    step: busy ? { label: captcha.asking ? "Tick the box to go on" : doing } : null,
    restart, sendCode, typeCode, goOn, bringAlong,
  };
}

export type CodeSignIn = ReturnType<typeof useCodeSignIn>;

// Where the steps are: a page of their own, a card in a page, or a dialog.
const LOOK = {
  landing: { Heading: "h1", heading: "text-title font-semibold text-balance", text: "text-balance text-muted", form: "w-full max-w-80 text-left" },
  card: { Heading: "h2", heading: "font-semibold", text: "text-sm text-subtle", form: "w-full" },
  dialog: { Heading: "h2", heading: "text-heading font-semibold", text: "text-sm text-muted", form: "w-full" },
} as const;

/**
 * The steps of `useCodeSignIn`: an address, then the code, then, only when the guest's work didn't come along, what to do
 * about it. `title` and `intro` head the first; `extra` goes under its field and `exit` is the way out of it.
 */
export function SignInSteps({
  flow,
  look,
  title,
  intro,
  extra,
  exit,
  offer,
  headingId,
}: {
  flow: CodeSignIn;
  look: keyof typeof LOOK;
  title: string;
  intro: ReactNode;
  extra?: ReactNode;
  exit?: ReactNode;
  /** Kept with the code asked for here (the card after a review). */
  offer?: PendingCode["offer"];
  headingId?: string;
}) {
  const { behind, busy, error, pendingCode, step } = flow;
  const { Heading, ...c } = LOOK[look];
  const fieldRef = useRefocusOnError(error, busy);
  const fieldId = useId();
  // A card appears by itself, so its first field leaves the focus alone.
  const autoFocus = look !== "card" || flow.moved;

  if (behind) {
    return (
      <>
        {/* Keyed: when Try again turns out too late, its button goes, and the new heading takes the focus. */}
        <Heading key={String(behind.late)} id={headingId} ref={focusHeading} className={c.heading}>
          You&apos;re signed in
        </Heading>
        <p className={c.text}>
          {behind.late
            ? "What you did here before you signed in, like your comments, can't come along any more. It stays here under the name you gave."
            : "We couldn't bring along what you did here before you signed in, like your comments."}
          {look !== "landing" && " To go on, you may need to open the link you were sent again."}
        </p>
        {error && <Alert tone="danger">{error}</Alert>}
        <BusyActions step={step} className={c.form}>
          <Button
            variant={look === "card" ? "secondary" : "primary"}
            size="md"
            className={look === "card" ? "max-sm:w-full sm:self-start" : "w-full"}
            onClick={() => (behind.late ? flow.goOn(behind) : flow.bringAlong(behind))}
          >
            {behind.late ? "Go on" : "Try again"}
          </Button>
        </BusyActions>
        {!behind.late && (
          <Button variant="link" size="sm" busy={busy} onClick={() => flow.goOn(behind)} className={cx(look !== "landing" && "self-start")}>
            Go on without it
          </Button>
        )}
      </>
    );
  }

  const field = {
    ref: fieldRef as Ref<HTMLInputElement>,
    autoFocus,
    id: fieldId,
    busy,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? `${fieldId}-error` : undefined,
  };
  /** The field and its button: one row in a card on a wide screen, else one under the other. */
  const form = (label: string, input: ReactNode, button: string, submit: () => void) => (
    <form
      key={label}
      noValidate={pendingCode !== null}
      className={cx("flex flex-col gap-3", c.form, look === "card" && "sm:flex-row sm:items-start")}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className={cx("flex flex-col gap-1", look === "card" && "sm:w-80")}>
        <label htmlFor={fieldId} className="text-sm font-medium">
          {label}
        </label>
        {input}
        {error && (
          <div id={`${fieldId}-error`}>
            <ErrorText>{error}</ErrorText>
          </div>
        )}
      </div>
      {/* In the row, level with the field: past its label. */}
      <BusyActions step={step} className={cx(look === "card" && "sm:mt-6 sm:min-w-40")}>
        <Button type="submit" variant={look === "card" ? "secondary" : "primary"} size="md" className="w-full">
          {button}
        </Button>
      </BusyActions>
    </form>
  );

  return (
    <>
      <Heading id={headingId} className={c.heading}>
        {pendingCode ? "Type the code we sent" : title}
      </Heading>
      {pendingCode ? (
        <>
          <p className={c.text}>
            It went to <span className="font-medium break-words text-foreground">{pendingCode.email}</span> and works for an hour.
          </p>
          {form(
            "Code",
            <Input
              {...field}
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              spellCheck={false}
              value={flow.typed}
              onChange={(e) => flow.setTyped(e.target.value)}
              className="font-mono tracking-[0.2em]"
            />,
            "Sign in",
            () => flow.typeCode(pendingCode),
          )}
          {flow.sentAgain && (
            <p role="status" tabIndex={-1} ref={focusOnMount} className="text-sm text-muted">
              We sent a new code. The one before no longer works.
            </p>
          )}
          <p className="text-sm text-muted">
            No email? Check spam, or{" "}
            <Button variant="link" size="sm" busy={busy} onClick={() => flow.sendCode(pendingCode.email, true, pendingCode.offer)}>
              send a new code
            </Button>
            .{" "}
            <Button variant="link" size="sm" busy={busy} onClick={flow.restart}>
              Change address
            </Button>
          </p>
        </>
      ) : (
        <>
          <p className={c.text}>{intro}</p>
          {form(
            "Your email",
            <Input
              {...field}
              name="email"
              type="email"
              required
              autoComplete="email"
              value={flow.email}
              onChange={(e) => flow.setEmail(e.target.value)}
            />,
            "Email me a code",
            () => flow.sendCode(flow.email.trim(), false, offer),
          )}
          {extra}
          {exit}
        </>
      )}
      {flow.captcha.box}
    </>
  );
}
