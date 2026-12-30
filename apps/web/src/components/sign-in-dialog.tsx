import "client-only";

import { useEffect, useId, useImperativeHandle, useRef, useState, type Ref } from "react";
import { SignInSteps, useCodeSignIn } from "@/components/code-sign-in";
import { Button, Dialog, type DialogHandle } from "@/components/ui";

/**
 * Signing in without leaving the page (#1008, ADR 0034 point 11), so the comment being written on it stays as it is. Opens
 * where the client was: at the code, if they're waiting for one. Put it outside the comment's form, which can't hold
 * another, and keep it mounted once `canSignIn` turns false: it closes then, and calls `onSignedIn`, which gives the focus
 * a place, as the button that opened it is gone.
 */
export function SignInDialog({
  ref,
  canSignIn,
  captchaKey,
  onSignedIn,
}: {
  ref: Ref<{ open: () => void }>;
  canSignIn: boolean;
  captchaKey: string | null;
  onSignedIn: () => void;
}) {
  const dialogRef = useRef<DialogHandle>(null);
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const flow = useCodeSignIn({ canSignIn, captchaKey });

  useImperativeHandle(ref, () => ({
    open() {
      setOpen(true);
      dialogRef.current?.showModal();
    },
  }));

  useEffect(() => {
    if (canSignIn || !dialogRef.current?.open) return;
    dialogRef.current.close();
    onSignedIn();
  }, [canSignIn, onSignedIn]);

  return (
    <Dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      busy={flow.busy}
      className="w-[440px]"
      onClose={() => {
        setOpen(false);
        // Closed on "Try again": the session is the account's already, so the page goes on as theirs.
        if (flow.behind) flow.goOn(flow.behind);
      }}
    >
      {open && (
        <div className="flex flex-col gap-3.5">
          <SignInSteps
            flow={flow}
            look="dialog"
            headingId={titleId}
            title="Sign in or sign up"
            intro="We'll email you a code. There's no password, and the comment you're writing stays here."
          />
          {!flow.behind && (
            <Button variant="link" size="sm" busy={flow.busy} className="self-start" onClick={() => dialogRef.current?.close()}>
              Back to your comment
            </Button>
          )}
        </div>
      )}
    </Dialog>
  );
}
