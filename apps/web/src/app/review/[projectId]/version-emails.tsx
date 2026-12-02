import "client-only";
import { useId, useState, useTransition } from "react";
import { Button, ErrorText, Input } from "@/components/ui";
import { checkVersionEmail, senderName, VERSION_EMAIL_FULL, VERSION_EMAIL_MAX } from "@/lib/version-email-rules";

// New-version emails on the review link (#262, ADR 0014 point 10, approved mockups 262-a-optin, 262-a-on, 262-b-sent,
// 262-phone). A: a card under the review, always there for a client. B: a prompt after a review is sent, only while this
// client has no address and the project is under its cap. Both save through the same route; the sheet holds the state.

export type VersionEmailState = { email: string | null; atCap: boolean };

async function save(projectId: string, email: string | null): Promise<{ ok: true; email: string | null } | { ok: false; error: string; atCap?: boolean }> {
  try {
    const res = await fetch(`/api/projects/${projectId}/version-email`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email }),
    });
    return await res.json();
  } catch {
    return { ok: false, error: "Couldn't reach the server. Try again." };
  }
}

/** The address field and "Email me", shared by A and B. Full width on a phone. */
function EmailForm({
  projectId,
  initial = "",
  label,
  onSaved,
  onCancel,
}: {
  projectId: string;
  initial?: string;
  label: string;
  onSaved: (s: VersionEmailState) => void;
  onCancel?: () => void;
}) {
  const id = useId();
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  function submit(e: React.FormEvent) {
    e.preventDefault();
    const checked = checkVersionEmail(value);
    if (!checked.ok || checked.value === null) {
      setError(checked.ok ? "Enter your email address." : checked.error);
      return;
    }
    start(async () => {
      setError(null);
      const r = await save(projectId, checked.value);
      if (r.ok) onSaved({ email: r.email, atCap: false });
      else if (r.atCap) onSaved({ email: null, atCap: true });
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
  onChange,
}: {
  projectId: string;
  studio: string | null;
  state: VersionEmailState;
  onChange: (s: VersionEmailState) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const sender = senderName(studio);
  const Sender = sender.charAt(0).toUpperCase() + sender.slice(1);

  if (state.email && !editing) {
    return (
      <section aria-label="New-version emails" className="flex flex-col gap-1 rounded-card border border-line bg-surface p-4">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            <h2 className="font-semibold">You&apos;ll get an email when there&apos;s a new version</h2>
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
                  if (r.ok) onChange({ email: null, atCap: false });
                  else setError(r.error);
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

  return (
    <section aria-label="New-version emails" className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4">
      <div>
        <h2 className="font-semibold">Get an email when there&apos;s a new version</h2>
        <p className="text-sm text-subtle">
          {state.atCap && !state.email
            ? VERSION_EMAIL_FULL
            : `Optional. ${Sender} sees this address, and you can turn it off here or from any email.`}
        </p>
      </div>
      {(!state.atCap || state.email) && (
        <EmailForm
          projectId={projectId}
          initial={editing ? (state.email ?? "") : ""}
          label="Email for new versions"
          onSaved={(s) => {
            setEditing(false);
            onChange(s);
          }}
          onCancel={editing ? () => setEditing(false) : undefined}
        />
      )}
    </section>
  );
}

/** B: the prompt after a review is sent, for a client with no address on a project under its cap. */
export function VersionEmailPrompt({
  projectId,
  projectTitle,
  studio,
  onChange,
}: {
  projectId: string;
  projectTitle: string;
  studio: string | null;
  onChange: (s: VersionEmailState) => void;
}) {
  return (
    <section aria-label="Hear about the next version" className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4">
      <div>
        <h2 className="font-semibold">Want to hear when the next version is up?</h2>
        <p className="text-sm text-subtle">
          We&apos;ll email you when {senderName(studio)} uploads a new version of {projectTitle}.
        </p>
      </div>
      <EmailForm projectId={projectId} label="Email for the next version" onSaved={onChange} />
    </section>
  );
}
