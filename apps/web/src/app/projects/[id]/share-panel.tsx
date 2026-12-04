"use client";

import { useId, useRef, useState, useTransition } from "react";
import { Button, ErrorText, Input, Switch } from "@/components/ui";
import { CLIENT_MESSAGE_MAX } from "@/lib/link-rules";
import { LocalDate } from "@/components/local-date";
import { createShareLink, removeVersionEmail, revokeShareLink, saveClientMessage, setClientsCanComment } from "./share-actions";

/** A client's new-version email address on this project's live link (#262). */
export type VersionEmailRow = { userId: string; email: string; since: string };

// The project's one share link (#20): it covers every track, including ones added later. Its settings (#230, mockup A)
// sit under a line once the link exists: the message to the client and the Comments switch. Each link has its own: a
// new link starts with no message and comments on.
// Since #462/#463 (design audit #398, change #2 A) it's a Share button in the page header, with a green dot while a link
// is live (its name says so too), opening all of it in a dialog (a bottom sheet under 640 px). Esc or Done closes it.
export function ShareButton({
  projectId,
  projectTitle,
  url,
  linkId,
  message,
  clientsCanComment,
  versionEmails,
}: {
  projectId: string;
  projectTitle: string;
  /** Clients' addresses for new-version emails (#262), oldest first. */
  versionEmails: VersionEmailRow[];
  url: string | null;
  /** The active link's id: its settings are saved to this link only. */
  linkId: string | null;
  message: string | null;
  clientsCanComment: boolean;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const live = Boolean(url && linkId);

  function open() {
    setError(null);
    setCopied(false);
    dialogRef.current?.showModal();
  }

  const run = (action: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      setError(null);
      setCopied(false);
      try {
        const r = await action();
        if (!r.ok) setError(r.error ?? "Something went wrong.");
      } catch {
        setError("Couldn't reach the server. Try again.");
      }
    });

  async function copy() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setError("Couldn't copy. Select the link and copy it manually.");
    }
  }

  return (
    <>
      <Button onClick={open} aria-label={live ? "Share, link on" : "Share"} aria-haspopup="dialog">
        {live && <span aria-hidden="true" className="size-2 rounded-full bg-success" data-testid="share-dot" />}
        Share
      </Button>
      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        onCancel={(e) => {
          // Like the page's other dialogs: an action's error shows here, so it stays open until the action ends.
          if (pending) e.preventDefault();
        }}
        className="m-auto w-[560px] max-w-[calc(100%-2rem)] rounded-card border border-line-strong bg-surface-raised p-5 text-foreground shadow-popover backdrop:bg-scrim max-sm:mb-0 max-sm:w-full max-sm:max-w-full max-sm:rounded-b-none"
      >
        <div className="flex flex-col gap-3">
          <div>
            <h2 id={titleId} className="text-heading font-semibold">
              Share with your client
            </h2>
            <p className="text-sm text-subtle">
              One link for every track in {projectTitle}, including tracks you add later. Anyone with it can listen and
              leave comments without an account. Revoking it cuts off every track (audio already open can keep playing
              for up to an hour).
            </p>
          </div>

          {url && linkId ? (
            <>
              <Input
                readOnly
                value={url}
                aria-label="Share link"
                onFocus={(e) => e.currentTarget.select()}
                className="w-full font-mono text-sm"
              />
              <div className="flex items-center gap-3">
                <Button onClick={copy}>{copied ? "Copied" : "Copy link"}</Button>
                <Button
                  variant="danger-link"
                  disabled={pending}
                  onClick={() => {
                    if (confirm("Revoke this link? It stops working right away for every track; audio someone already has open can keep playing for up to an hour. This can't be undone.")) {
                      run(() => revokeShareLink(projectId, linkId));
                    }
                  }}
                >
                  Revoke
                </Button>
              </div>
              <VersionEmails projectId={projectId} rows={versionEmails} />
              {/* Keyed by the link: a new link starts from its own (empty) settings, not the old link's draft. */}
              <LinkSettings key={linkId} projectId={projectId} linkId={linkId} message={message} clientsCanComment={clientsCanComment} />
            </>
          ) : (
            <Button variant="primary" disabled={pending} onClick={() => run(() => createShareLink(projectId))} className="w-fit">
              {pending ? "Creating…" : "Create share link"}
            </Button>
          )}

          {error && <ErrorText>{error}</ErrorText>}
          <div className="flex justify-end">
            <Button onClick={() => dialogRef.current?.close()} disabled={pending} className="max-sm:w-full">
              Done
            </Button>
          </div>
        </div>
      </dialog>
    </>
  );
}

// Who gets new-version emails (#262, mockup 262-share): under the link, before the message. Each address with when it
// was added and a Remove (no confirm: the client can add it again). Revoking the link clears them in the database.
function VersionEmails({ projectId, rows }: { projectId: string; rows: VersionEmailRow[] }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <div className="-mx-5 mt-1 border-t border-line" />
      <section aria-label="New-version emails" className="flex flex-col gap-2">
        <div>
          <h3 className="text-sm font-medium">New-version emails</h3>
          <p className="text-sm text-subtle">
            {rows.length
              ? "Clients can ask for an email when you upload a new version. These addresses get one, grouped per project."
              : "No client has asked for new-version emails yet."}
          </p>
        </div>
        {rows.length > 0 && (
          <ul className="flex flex-col gap-1">
            {rows.map((r) => (
              <li key={r.userId} className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                <span className="min-w-0 break-all">
                  <span className="font-mono">{r.email}</span>{" "}
                  <span className="text-subtle">
                    since <LocalDate iso={r.since} format="day" />
                  </span>
                </span>
                <Button
                  variant="danger-link"
                  size="sm"
                  disabled={pending}
                  aria-label={`Remove ${r.email}`}
                  onClick={() =>
                    start(async () => {
                      setError(null);
                      try {
                        const res = await removeVersionEmail(projectId, r.userId);
                        if (!res.ok) setError(res.error);
                      } catch {
                        setError("Couldn't reach the server. Try again.");
                      }
                    })
                  }
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-subtle">Revoking the link removes these addresses. At most 5 per project.</p>
        {error && <ErrorText>{error}</ErrorText>}
      </section>
    </>
  );
}

function LinkSettings({
  projectId,
  linkId,
  message,
  clientsCanComment,
}: {
  projectId: string;
  linkId: string;
  message: string | null;
  clientsCanComment: boolean;
}) {
  const ids = { message: useId(), hint: useId(), comments: useId() };
  const [draft, setDraft] = useState(message ?? "");
  const [saving, startSaving] = useTransition();
  const [saved, setSaved] = useState(false);
  const [messageError, setMessageError] = useState<string | null>(null);
  // Saves on change, like Show resolved. Shown at once; set back if the save fails.
  const [comments, setComments] = useState(clientsCanComment);
  const [switching, startSwitching] = useTransition();
  const [commentsError, setCommentsError] = useState<string | null>(null);
  const unchanged = draft.trim() === (message ?? "");

  function save() {
    startSaving(async () => {
      setMessageError(null);
      setSaved(false);
      try {
        const r = await saveClientMessage(projectId, linkId, draft);
        if (r.ok) {
          setDraft(draft.trim());
          setSaved(true);
        } else setMessageError(r.error);
      } catch {
        setMessageError("Couldn't reach the server. Try again.");
      }
    });
  }

  function toggle(on: boolean) {
    setComments(on);
    startSwitching(async () => {
      setCommentsError(null);
      try {
        const r = await setClientsCanComment(projectId, linkId, on);
        if (!r.ok) {
          setComments(!on);
          setCommentsError(r.error);
        }
      } catch {
        setComments(!on);
        setCommentsError("Couldn't reach the server. Try again.");
      }
    });
  }

  return (
    <>
      <div className="-mx-5 mt-1 border-t border-line" />
      <div className="flex flex-col gap-1">
        <label htmlFor={ids.message} className="text-sm font-medium">
          Message to your client <span className="font-normal text-subtle">(optional)</span>
        </label>
        <textarea
          id={ids.message}
          rows={2}
          maxLength={CLIENT_MESSAGE_MAX}
          value={draft}
          aria-describedby={ids.hint}
          aria-invalid={messageError ? true : undefined}
          placeholder="Who should send the review, what to listen for…"
          onChange={(e) => {
            setDraft(e.target.value);
            setSaved(false);
          }}
          className="min-h-16 rounded-control border border-line-strong bg-surface px-3 py-2.5 text-foreground placeholder:text-faint hover:border-line-active focus-visible:border-focus-ring focus-visible:outline-offset-0"
        />
        <div className="flex items-start justify-between gap-3">
          <p id={ids.hint} className="text-xs text-subtle">
            Shown at the top of the review page, under the project title. Changes show on their next visit.
          </p>
          <span className="shrink-0 font-mono text-xs text-subtle" data-testid="message-count">
            {draft.length} / {CLIENT_MESSAGE_MAX}
          </span>
        </div>
        {messageError && <ErrorText>{messageError}</ErrorText>}
      </div>
      <div className="flex items-center gap-3">
        <Button onClick={save} disabled={saving || unchanged} className="w-fit">
          {saving ? "Saving…" : "Save message"}
        </Button>
        {saved && unchanged && (
          <span className="text-sm text-subtle" role="status">
            {draft.trim() ? "Saved" : "Message removed"}
          </span>
        )}
        {/* Done doesn't save it (#463 review): say so while the draft differs from what's saved. */}
        {!unchanged && !saving && <span className="text-sm text-subtle">Not saved</span>}
      </div>
      <div className="flex items-start justify-between gap-4">
        <div>
          <p id={ids.comments} className="text-sm font-medium">
            Comments
          </p>
          <p className="text-sm text-subtle">
            Clients with this link can leave comments on the waveform. Turn off to take approvals and notes only.
          </p>
        </div>
        <Switch
          checked={comments}
          onCheckedChange={toggle}
          disabled={switching}
          aria-labelledby={ids.comments}
          data-testid="client-comments"
          className="shrink-0"
        >
          {comments ? "On" : "Off"}
        </Switch>
      </div>
      {commentsError && <ErrorText>{commentsError}</ErrorText>}
    </>
  );
}
