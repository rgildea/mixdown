import "client-only";

import { useEffect, useId, useState } from "react";
import { setVersionEmail } from "@/app/review-actions";
import { readPending, SignInSteps, useCodeSignIn } from "@/components/code-sign-in";
import { focusHeading } from "@/components/step-focus";
import { Button, ErrorText } from "@/components/ui";
import { senderName } from "@/lib/version-email-rules";

// The offer of a client account, once a guest's review is sent (#1008, ADR 0034 points 10, 17 and 19, approved mockup
// offer-*). One card; Not now closes it for good on that project, in this browser (the Terms name it).

const closedKey = (projectId: string) => `mixdown-no-offer:${projectId}`;
function readClosed(projectId: string) {
  try {
    return localStorage.getItem(closedKey(projectId)) !== null;
  } catch {
    return false;
  }
}

/**
 * Whether the card shows: after a review sent in this page view, or on a page that was reloaded while waiting for a code
 * asked for on it. `done` once they signed in here: null before, else why the emails they ticked couldn't be turned on.
 */
export function useAccountOffer({ projectId, guest, justSent }: { projectId: string; guest: boolean; justSent: boolean }) {
  // Closed until the browser's own answer is read, after hydration.
  const [closed, setClosed] = useState(true);
  const [waiting, setWaiting] = useState(false);
  const [done, setDone] = useState<{ emailError: string | null } | null>(null);
  /* eslint-disable react-hooks/set-state-in-effect -- the browser's storage only exists after hydration */
  useEffect(() => {
    setClosed(readClosed(projectId));
    setWaiting(readPending()?.offer !== undefined);
  }, [projectId]);
  /* eslint-enable react-hooks/set-state-in-effect */
  return {
    asking: guest && !closed && (justSent || waiting),
    done: guest ? null : done,
    setDone,
    close() {
      setClosed(true);
      try {
        localStorage.setItem(closedKey(projectId), "1");
      } catch {
        // No storage: closed for this page view.
      }
    },
  };
}

/** The card: an address, the code, then the page as that client. `canAskUpdates`: they get no emails yet and there's room. */
export function AccountOffer({
  projectId,
  studio,
  captchaKey,
  canAskUpdates,
  onDone,
  onClose,
}: {
  projectId: string;
  studio: string | null;
  captchaKey: string | null;
  canAskUpdates: boolean;
  onDone: (done: { emailError: string | null }) => void;
  onClose: () => void;
}) {
  const [updates, setUpdates] = useState(false);
  const tickId = useId();
  const flow = useCodeSignIn({
    canSignIn: true,
    captchaKey,
    async onSignedIn({ email, offer }) {
      const saved = offer?.updates
        ? await setVersionEmail({ projectId, email }).catch(() => ({ ok: false as const, error: "Couldn't reach the server." }))
        : null;
      onDone({ emailError: saved && !saved.ok ? saved.error : null });
    },
  });
  const sender = senderName(studio);
  return (
    <section aria-label="Listener account" className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4">
      <SignInSteps
        flow={flow}
        look="card"
        title="Coming back on another device?"
        intro="Sign in or sign up for a free listener account, and your comments and reviews are yours on any phone or computer. There's no password, and you never need it to listen."
        offer={{ updates }}
        extra={
          <>
            {canAskUpdates && (
              <label htmlFor={tickId} className="flex items-start gap-2.5 text-sm">
                <input
                  id={tickId}
                  type="checkbox"
                  checked={updates}
                  onChange={(e) => setUpdates(e.target.checked)}
                  disabled={flow.busy}
                  className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]"
                />
                <span>Also email me about new versions and when my files are ready</span>
              </label>
            )}
            <p className="text-xs text-subtle">
              {sender.charAt(0).toUpperCase() + sender.slice(1)} sees your address only if you ask for those emails.
            </p>
          </>
        }
        exit={
          <Button variant="link" size="sm" busy={flow.busy} onClick={onClose} className="self-start">
            Not now
          </Button>
        }
      />
    </section>
  );
}

/** The card's last word, in its place once the page is theirs. */
export function AccountOfferDone({ emailError }: { emailError: string | null }) {
  return (
    <section aria-label="Listener account" className="flex flex-col gap-1 rounded-card border border-line bg-surface p-4">
      <h2 ref={focusHeading} className="font-semibold">
        You&apos;re signed in
      </h2>
      <p className="text-sm text-subtle">On another device, open the link you were sent and sign in with the same email.</p>
      {emailError && <ErrorText>We couldn&apos;t turn on the emails. {emailError}</ErrorText>}
    </section>
  );
}
