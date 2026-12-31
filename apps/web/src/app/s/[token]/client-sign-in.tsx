"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { SignInSteps, useCodeSignIn } from "@/components/code-sign-in";
import { focusHeading } from "@/components/step-focus";
import { Button } from "@/components/ui";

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
  const flow = useCodeSignIn({ canSignIn, captchaKey });
  const [asked, setAsked] = useState(false);
  const landingRef = useRef<HTMLDivElement>(null);

  // Signed in here, or signed out from the menu: what had the focus is gone, so it goes to the landing's heading.
  const steps = canSignIn && (asked || flow.pendingCode !== null);
  const before = useRef({ steps, canSignIn });
  useEffect(() => {
    if ((before.current.steps && !steps) || (canSignIn && !before.current.canSignIn)) {
      focusHeading(landingRef.current?.querySelector("h1") ?? null);
    }
    before.current = { steps, canSignIn };
    // eslint-disable-next-line react-hooks/set-state-in-effect -- signing out again shows the landing, not the first step
    if (!canSignIn) setAsked(false);
  }, [steps, canSignIn]);

  if (!steps) {
    return (
      <>
        <div ref={landingRef} className="contents">
          {children}
        </div>
        {canSignIn && (
          <p className="text-sm text-muted">
            <Button variant="link" size="sm" onClick={() => setAsked(true)}>
              Sign in or sign up for a free listener account
            </Button>
          </p>
        )}
        {terms}
      </>
    );
  }
  return (
    <>
      <SignInSteps
        flow={flow}
        look="landing"
        title="Sign in or sign up"
        intro="We'll email you a code. There's no password."
        exit={
          <Button
            variant="link"
            size="sm"
            busy={flow.busy}
            onClick={() => {
              flow.restart();
              setAsked(false);
            }}
          >
            Listen without signing in
          </Button>
        }
      />
      {terms}
    </>
  );
}
