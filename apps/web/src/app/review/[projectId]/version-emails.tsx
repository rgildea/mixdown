import "client-only";
import { useId, useState, useTransition } from "react";
import { Button, ErrorText, Input } from "@/components/ui";
import { checkVersionEmail, senderName, VERSION_EMAIL_FULL, VERSION_EMAIL_MAX } from "@/lib/version-email-rules";
import { setVersionEmail } from "@/app/review-actions";

// New-version emails on the review link (#262, ADR 0014 point 10, approved mockups 262-a-optin, 262-a-on, 262-b-sent,
// 262-phone). A: under the review, always there for a client: one line until Email me opens the field (#465); a card once on. B: a prompt after a review is sent, only while this
// client has no address and the project is under its cap. Both save through the `setVersionEmail` Server Action, which refreshes the page (ADR 0022, #413): the address and
// the project's cap come back as props.

export type VersionEmailState = { email: string | null; atCap: boolean };

const save = (projectId: string, email: string | null) =>
  setVersionEmail({ projectId, email }).catch(() => ({ ok: false as const, error: "Couldn't reach the server. Try again." }));

/** The address field and "Email me", shared by A and B. Full width on a phone. */
function EmailForm({
  projectId,
  initial = "",
  label,
  autoFocus,
  onSaved,
  onCancel,
}: {
  projectId: string;
  initial?: string;
  label: string;
  autoFocus?: boolean;
  onSaved?: () => void;
  onCancel?: () => void;
}) {
  const id = useId();
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  function submit(e: React.SubmitEvent) {
    e.preventDefault();
    const checked = checkVersionEmail(value);
    if (!checked.ok || checked.value === null) {
      setError(checked.ok ? "Enter your email address." : checked.error);
      return;
    }
    start(async () => {
      setError(null);
      const r = await save(projectId, checked.value);
      if (r.ok) onSaved?.();
      else setError(r.error);
    });
  }
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-1">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Input
          id={id}
          autoFocus={autoFocus}
          type="email"
          autoComplete="email"
          inputMode="email"
          maxLength={VERSION_EMAIL_MAX}
          placeholder="you@example.com"
          value={value}
          aria-invalid={error ? true : undefined}
          onChange={(e) => {
            setValue(e.target.value);
            setError(null);
          }}
          className="h-11 w-full sm:h-control sm:w-80"
        />
        <Button type="submit" disabled={pending} className="h-11 w-full sm:h-control sm:w-auto">
          {pending ? "Saving…" : "Email me"}
        </Button>
        {onCancel && (
          <Button variant="subtle-link" size="sm" onClick={onCancel} className="self-start sm:self-center">
            Cancel
          </Button>
        )}
      </div>
      {error && <ErrorText>{error}</ErrorText>}
    </form>
  );
}

/** A: the card under the review sheet. */
export function VersionEmailCard({
  projectId,
  studio,
  state,
}: {
  projectId: string;
  studio: string | null;
  state: VersionEmailState;
}) {
  const [editing, setEditing] = useState(false);
  const [opening, setOpening] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const sender = senderName(studio);
  const Sender = sender.charAt(0).toUpperCase() + sender.slice(1);

  if (state.email && !editing) {
    return (
      <section aria-label="Email updates" className="flex flex-col gap-1 rounded-card border border-line bg-surface p-4">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            <h2 className="font-semibold">You&apos;ll get an email about new versions and your files</h2>
            <p className="break-words text-sm text-subtle">
              At <span className="font-mono">{state.email}</span>. {Sender} can see this address.
            </p>
          </div>
          <span className="flex gap-4">
            <Button variant="link" size="sm" onClick={() => setEditing(true)}>
              Change
            </Button>
            <Button
              variant="link"
              size="sm"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  setError(null);
                  const r = await save(projectId, null);
                  if (!r.ok) setError(r.error);
                })
              }
            >
              Turn off
            </Button>
          </span>
        </div>
        {error && <ErrorText>{error}</ErrorText>}
      </section>
    );
  }

  // Not opted in (#465, mockup 398 client-review-B): one line, and Email me opens today's field in its place.
  if (!opening && !editing) {
    return (
      <section aria-label="Email updates" className="text-sm text-subtle">
        {state.atCap ? (
          <p>{VERSION_EMAIL_FULL}</p>
        ) : (
          <p>
            Want an email when there&apos;s a new version or your files are ready?{" "}
            <Button variant="link" size="sm" onClick={() => setOpening(true)}>
              Email me
            </Button>
          </p>
        )}
      </section>
    );
  }

  return (
    <section aria-label="Email updates" className="flex flex-col gap-2">
      <p className="text-sm text-subtle">
        {editing ? "Change the address for new versions and files." : "Want an email when there’s a new version or your files are ready?"} {Sender} sees
        this address, and you can turn it off here or from any email.
      </p>
      <EmailForm
        projectId={projectId}
        initial={editing ? (state.email ?? "") : ""}
        label="Email for new versions and files"
        autoFocus
        onSaved={() => {
          setEditing(false);
          setOpening(false);
        }}
        onCancel={() => {
          setEditing(false);
          setOpening(false);
        }}
      />
    </section>
  );
}

/** B: the prompt after a review is sent, for a client with no address on a project under its cap. */
export function VersionEmailPrompt({
  projectId,
  projectTitle,
  studio,
}: {
  projectId: string;
  projectTitle: string;
  studio: string | null;
}) {
  return (
    <section aria-label="Hear about the next version" className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4">
      <div>
        <h2 className="font-semibold">Want to hear when the next version is up?</h2>
        <p className="text-sm text-subtle">
          We&apos;ll email you when {senderName(studio)} uploads a new version of {projectTitle}, and when your files are ready.
        </p>
      </div>
      <EmailForm projectId={projectId} label="Email for the next version" />
    </section>
  );
}
