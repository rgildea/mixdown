"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { Button, cx, ErrorText, Input, Switch } from "@/components/ui";
import { answerPaid, downloadsQuestion, setDownloads, setPreview, type AccessAnswers } from "@/lib/access-rules";
import { CLIENT_MESSAGE_MAX, checkLinkPassword, closingMoment, dayValue, lastOpenMoment, PASSWORD_MAX } from "@/lib/link-rules";
import { LocalDate } from "@/components/local-date";
import { ShareIcon } from "@/components/share-icon";
import { useRefocusOnError } from "@/components/use-refocus-on-error";
import {
  createShareLink,
  removeVersionEmail,
  revokeShareLink,
  saveClientAccess,
  saveClientMessage,
  setClientsCanComment,
  setLinkClosingDate,
  setLinkPassword,
} from "./share-actions";

/** A client's new-version email address on this project's live link (#262). */
export type VersionEmailRow = { userId: string; email: string; since: string };

// The project's one share link (#20): it covers every track, including ones added later. Its settings (#230, mockup A)
// sit under a line once the link exists: the message to the client and the Comments switch. Each link has its own: a
// new link starts with no message and comments on.
// Since #462/#463 (design audit #398, change #2 A) it's a Share button in the page header, opening all of it in a dialog
// (a bottom sheet under 640 px). Esc or Done closes it. The button shows a share icon until the project is shared and a
// green dot while a link is live (#542; its name says so too); revoking the last link brings the icon back. A link whose
// closing date has passed (#608, ADR 0028 point 14) isn't live: no dot, and the dialog says it closed.
// What clients get before release (#427, mockups approved in PR #545): two questions before a link exists ("Before you
// share" the first time; the button is disabled until "Get paid?" is answered), then under the live link, saved on change.
export function ShareButton({
  projectId,
  projectTitle,
  url,
  linkId,
  message,
  clientsCanComment,
  closesAt,
  passwordOn,
  closed,
  filesReleased,
  versionEmails,
  access,
  unpaidDelivery,
  openOnLoad,
  primary = false,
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
  /** The link's closing date (#608): the moment it closes, or null for never. */
  closesAt: string | null;
  /** The link has a password (#428): only whether, never what. */
  passwordOn: boolean;
  /** The closing date has passed (decided on the server, as the database does). */
  closed: boolean;
  /** A delivery is out: its files close with the link (ADR 0028 point 5). */
  filesReleased: boolean;
  /** The project's answers: `paid` is null until the first share. */
  access: AccessAnswers;
  /** A released delivery waits for payment: downloads before release can't be turned on. */
  unpaidDelivery: boolean;
  /** `?share` (the release page's "in Share" link): open the dialog at once. */
  openOnLoad?: boolean;
  /** The header's amber action (#696): the project has tracks and no live link. */
  primary?: boolean;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const live = Boolean(url && linkId) && !closed;
  const firstShare = access.paid === null;
  // Before a link exists the answers are a draft, sent with Create share link.
  const [draft, setDraft] = useState(access);

  function open() {
    setError(null);
    setCopied(false);
    setDraft(access);
    dialogRef.current?.showModal();
  }

  useEffect(() => {
    if (openOnLoad) dialogRef.current?.showModal();
  }, [openOnLoad]);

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
      <Button variant={primary ? "primary" : "secondary"} onClick={open} aria-label={live ? "Share, link on" : "Share"} aria-haspopup="dialog">
        {live ? <span aria-hidden="true" className="size-2 rounded-full bg-success" data-testid="share-dot" /> : <ShareIcon />}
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
              {closed && closesAt && (
                <p className="rounded-control border border-accent-line bg-accent-surface px-3 py-2 text-sm text-foreground" data-testid="link-closed">
                  <span aria-hidden="true" className="mr-2 text-accent-text">
                    ⚠
                  </span>
                  <span className="font-medium">
                    Closed on <LocalDate iso={lastOpenMoment(closesAt)} format="weekday" />.
                  </span>{" "}
                  Clients see &ldquo;This link closed on <LocalDate iso={lastOpenMoment(closesAt)} format="day" />&rdquo;. Set a later date or
                  clear it to reopen the same link.
                </p>
              )}
              <LiveAccess key={`${access.paid}-${access.access}`} projectId={projectId} saved={access} unpaidDelivery={unpaidDelivery} />
              <VersionEmails projectId={projectId} rows={versionEmails} />
              {/* Keyed by the link: a new link starts from its own (empty) settings, not the old link's draft. */}
              <LinkSettings
                key={linkId}
                projectId={projectId}
                linkId={linkId}
                message={message}
                clientsCanComment={clientsCanComment}
                closesAt={closesAt}
                passwordOn={passwordOn}
                closed={closed}
                filesReleased={filesReleased}
              />
            </>
          ) : (
            <>
              <div className="-mx-5 border-t border-line" />
              <AccessQuestions
                title={firstShare ? "Before you share" : "What clients get before release"}
                answers={draft}
                onChange={setDraft}
                unpaidDelivery={unpaidDelivery}
                disabled={pending}
              />
            </>
          )}

          {error && <ErrorText>{error}</ErrorText>}
          {/* A closed link is still the project's link (#608): Done, not Create share link. */}
          {url && linkId ? (
            <div className="flex justify-end">
              <Button onClick={() => dialogRef.current?.close()} disabled={pending} className="max-sm:w-full">
                Done
              </Button>
            </div>
          ) : (
            <>
              <div className="-mx-5 border-t border-line" />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-subtle">
                  {draft.paid === null ? "Answer the first question to create the link." : "You can change these later, here."}
                </p>
                <div className="ml-auto flex gap-3 max-sm:w-full max-sm:flex-col-reverse">
                  <Button onClick={() => dialogRef.current?.close()} disabled={pending}>
                    Done
                  </Button>
                  <Button
                    variant="primary"
                    disabled={pending || draft.paid === null}
                    onClick={() => run(() => createShareLink(projectId, { paid: draft.paid, access: draft.access }))}
                  >
                    {pending ? "Creating…" : "Create share link"}
                  </Button>
                </div>
              </div>
            </>
          )}
        </div>
      </dialog>
    </>
  );
}

// Who gets client emails, new versions (#262, mockup 262-share) and released files (#456, mockup 456-share): under the link, before the message. Each address with when it
// was added and a Remove (no confirm: the client can add it again). Revoking the link clears them in the database.
function VersionEmails({ projectId, rows }: { projectId: string; rows: VersionEmailRow[] }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <div className="-mx-5 mt-1 border-t border-line" />
      <section aria-label="Client emails" className="flex flex-col gap-2">
        <div>
          <h3 className="text-sm font-medium">Client emails</h3>
          <p className="text-sm text-subtle">
            {rows.length
              ? "Clients can ask for an email when you upload a new version and when you release files. These addresses get them."
              : "No client has asked for emails yet."}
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
  closesAt,
  passwordOn,
  closed,
  filesReleased,
}: {
  projectId: string;
  linkId: string;
  message: string | null;
  clientsCanComment: boolean;
  closesAt: string | null;
  passwordOn: boolean;
  closed: boolean;
  filesReleased: boolean;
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
      <LinkPassword projectId={projectId} linkId={linkId} on={passwordOn} />
      <ClosingDate projectId={projectId} linkId={linkId} closesAt={closesAt} closed={closed} filesReleased={filesReleased} />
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
            Comments and reviews
          </p>
          <p className="text-sm text-subtle">
            Clients with this link can comment on the waveform and send you a review. Turn off for listening only.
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

/**
 * The link's "Password" row (#428, mockups B2/B3 of the #538 flow review, on today's dialog): None · Add, or On · Change
 * · Remove. Add and Change open the field in place, typed in clear with Hide (the studio has to send it on), with the
 * hint and Set password. Nothing reads it back: the database keeps a hash (ADR 0028 point 8). Each change saves on its
 * own; adding or changing it asks every client already in to type it on their next visit (point 10).
 */
function LinkPassword({ projectId, linkId, on }: { projectId: string; linkId: string; on: boolean }) {
  const ids = { label: useId(), field: useId(), hint: useId() };
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [hidden, setHidden] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function save(password: string) {
    start(async () => {
      setError(null);
      try {
        const r = await setLinkPassword(projectId, linkId, password);
        if (r.ok) {
          setEditing(false);
          setValue("");
        } else setError(r.error);
      } catch {
        setError("Couldn't reach the server. Try again.");
      }
    });
  }

  function edit() {
    setError(null);
    setValue("");
    setHidden(false);
    setEditing(true);
  }

  const action = (text: string, onClick: () => void, label?: string) => (
    <Button variant="link" size="sm" disabled={pending} onClick={onClick} aria-label={label}>
      {text}
    </Button>
  );

  return (
    <div className="flex flex-col gap-2" data-testid="link-password">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p id={ids.label} className="text-sm font-medium">
          Password
        </p>
        {!editing && (
          <div className="flex items-baseline gap-3 text-sm">
            {on ? (
              <>
                <span className="text-foreground" data-testid="link-password-value">
                  On
                </span>
                {action("Change", edit, "Change the password")}
                {action("Remove", () => save(""), "Remove the password")}
              </>
            ) : (
              <>
                <span className="text-subtle" data-testid="link-password-value">
                  None
                </span>
                {action("Add", edit, "Add a password")}
              </>
            )}
          </div>
        )}
      </div>
      {editing && (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const checked = checkLinkPassword(value);
            if (!checked.ok) setError(checked.error);
            else if (checked.value === null) setError("Type a password.");
            else save(checked.value);
          }}
        >
          <div className="flex items-center gap-3">
            <Input
              id={ids.field}
              type={hidden ? "password" : "text"}
              required
              value={value}
              maxLength={PASSWORD_MAX * 2}
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              onChange={(e) => setValue(e.target.value)}
              aria-labelledby={ids.label}
              aria-describedby={ids.hint}
              aria-invalid={error ? true : undefined}
              disabled={pending}
              className="w-full min-w-0 flex-1"
            />
            <Button variant="link" size="sm" onClick={() => setHidden(!hidden)} aria-pressed={hidden}>
              {hidden ? "Show" : "Hide"}
            </Button>
          </div>
          <p id={ids.hint} className="text-xs text-subtle">
            6 to 64 characters, case-sensitive. Clients type it once in each browser. Use a phrase: a common word can be
            guessed.
            {on
              ? " Everyone already in types the new one on their next visit."
              : " Clients already in type it on their next visit too."}
          </p>
          <div className="flex items-center gap-3">
            <Button type="submit" disabled={pending || !value}>
              {pending ? "Saving…" : "Set password"}
            </Button>
            <Button variant="link" onClick={() => setEditing(false)} disabled={pending}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      {error && <ErrorText>{error}</ErrorText>}
    </div>
  );
}

/**
 * The link's "Closes" row (#608, mockups B2/B4 of the #538 flow review, on today's dialog): Never · Set a date, or End
 * of Sun, Dec 20 · Change · Clear, or Closed Tue, Dec 8 · Change · Clear. Set a date and Change open the browser's own
 * date field in place; the day closes at its end in the studio's time zone. Each change saves on its own.
 */
function ClosingDate({
  projectId,
  linkId,
  closesAt,
  closed,
  filesReleased,
}: {
  projectId: string;
  linkId: string;
  closesAt: string | null;
  closed: boolean;
  filesReleased: boolean;
}) {
  const ids = { label: useId(), field: useId(), hint: useId(), error: useId() };
  const [editing, setEditing] = useState(false);
  const [day, setDay] = useState("");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const fieldRef = useRefocusOnError(error, pending);

  function save(value: string | null) {
    start(async () => {
      setError(null);
      try {
        const r = await setLinkClosingDate(projectId, linkId, value);
        if (r.ok) setEditing(false);
        else setError(r.error);
      } catch {
        setError("Couldn't reach the server. Try again.");
      }
    });
  }

  function edit() {
    setError(null);
    setDay(closesAt && !closed ? dayValue(new Date(lastOpenMoment(closesAt))) : "");
    setEditing(true);
  }

  const action = (text: string, onClick: () => void, label?: string) => (
    <Button variant="link" size="sm" disabled={pending} onClick={onClick} aria-label={label}>
      {text}
    </Button>
  );

  return (
    <div className="flex flex-col gap-2" data-testid="link-closes">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p id={ids.label} className="text-sm font-medium">
          Closes
        </p>
        {!editing && (
          <div className="flex items-baseline gap-3 text-sm">
            {closesAt === null ? (
              <>
                <span className="text-subtle">Never</span>
                {action("Set a date", edit, "Set a closing date")}
              </>
            ) : (
              <>
                <span className={closed ? "text-accent-text" : "text-foreground"} data-testid="link-closes-value">
                  {closed ? "Closed " : "End of "}
                  <LocalDate iso={lastOpenMoment(closesAt)} format="weekday" />
                </span>
                {action("Change", edit, "Change the closing date")}
                {action("Clear", () => save(null), "Clear the closing date")}
              </>
            )}
          </div>
        )}
      </div>
      {editing && (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const at = closingMoment(day);
            if (!at) setError("Pick a day.");
            else save(at);
          }}
        >
          <div className="flex flex-wrap items-center gap-3">
            <Input
              ref={fieldRef}
              id={ids.field}
              type="date"
              required
              value={day}
              min={dayValue(new Date())}
              onChange={(e) => setDay(e.target.value)}
              aria-labelledby={ids.label}
              aria-describedby={error ? `${ids.error} ${ids.hint}` : ids.hint}
              busy={pending}
              className="w-auto"
            />
            <Button type="submit" disabled={pending || !day}>
              {pending ? "Saving…" : "Save date"}
            </Button>
            <Button variant="link" onClick={() => setEditing(false)} disabled={pending}>
              Cancel
            </Button>
          </div>
          <p id={ids.hint} className="text-xs text-subtle">
            Closes at the end of that day, your time. Clients already in lose access too; change or clear the date to
            reopen the same link.
          </p>
        </form>
      )}
      {filesReleased && (closesAt !== null || editing) && (
        <p className="text-xs text-subtle" data-testid="link-closes-files">
          Released files close with the link.
        </p>
      )}
      {error && (
        <div id={ids.error}>
          <ErrorText>{error}</ErrorText>
        </div>
      )}
    </div>
  );
}

// The live link's "What clients get before release" (#427): each change saves at once, like the Comments switch, and
// goes back if the database refuses it (a preview not made yet, released files waiting for payment).
function LiveAccess({ projectId, saved, unpaidDelivery }: { projectId: string; saved: AccessAnswers; unpaidDelivery: boolean }) {
  const [answers, setAnswers] = useState(saved);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function change(next: AccessAnswers) {
    if (next.paid === null || (next.paid === answers.paid && next.access === answers.access)) return;
    const before = answers;
    setAnswers(next);
    start(async () => {
      setError(null);
      try {
        const r = await saveClientAccess(projectId, next.paid, next.access);
        if (!r.ok) {
          setAnswers(before);
          setError(r.error);
        }
      } catch {
        setAnswers(before);
        setError("Couldn't reach the server. Try again.");
      }
    });
  }

  return (
    <>
      <div className="-mx-5 mt-1 border-t border-line" />
      <AccessQuestions
        title="What clients get before release"
        answers={answers}
        onChange={change}
        unpaidDelivery={unpaidDelivery}
        disabled={pending}
      />
      {error && <ErrorText>{error}</ErrorText>}
    </>
  );
}

/**
 * The two questions (ADR 0025, mockup 427): "Get paid before files go out?" (Yes / No, nothing picked on a first share)
 * with a line on what clients hear and a link to switch, then "Allow downloads before release?" (hidden while clients
 * hear the preview, disabled with a hint while Get paid is Yes or released files wait for payment). Never says
 * "preview copy" to the studio (RG, 2026-12-05).
 */
function AccessQuestions({
  title,
  answers,
  onChange,
  unpaidDelivery,
  disabled,
}: {
  title: string;
  answers: AccessAnswers;
  onChange: (a: AccessAnswers) => void;
  unpaidDelivery: boolean;
  disabled: boolean;
}) {
  const ids = { paid: useId(), downloads: useId() };
  const dl = downloadsQuestion(answers, unpaidDelivery);
  const preview = answers.access === "preview";
  const link = (text: string, to: boolean) => (
    <button
      type="button"
      disabled={disabled}
      onClick={() => onChange(setPreview(answers, to))}
      className="cursor-pointer text-foreground underline decoration-line-active underline-offset-4 hover:decoration-foreground disabled:cursor-default"
    >
      {text}
    </button>
  );
  const yesNo = (value: boolean, text: string) => (
    <button
      type="button"
      aria-pressed={answers.paid === value}
      disabled={disabled}
      onClick={() => onChange(answerPaid(answers, value))}
      className={cx(
        "cursor-pointer rounded-[4px] px-3.5 py-1 text-sm leading-5 max-sm:py-2",
        answers.paid === value ? "bg-accent-surface text-accent-text ring-1 ring-accent-line ring-inset" : "text-muted hover:text-foreground",
      )}
    >
      {text}
    </button>
  );

  return (
    <section aria-label={title} className="flex flex-col gap-3" data-testid="client-access">
      <h3 className="font-mono text-xs text-subtle uppercase">{title}</h3>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <p id={ids.paid} className="text-sm font-medium">
            Get paid before files go out?
          </p>
          <div
            role="group"
            aria-labelledby={ids.paid}
            className="inline-flex gap-0.5 rounded-control bg-surface-sunken p-0.5 ring-1 ring-line-strong ring-inset"
          >
            {yesNo(true, "Yes")}
            {yesNo(false, "No")}
          </div>
        </div>
        {answers.paid === true && preview && (
          <p className="border-l-2 border-accent-line pl-3 text-sm text-subtle" data-testid="access-line">
            Clients hear a lower-quality preview (192 kbps AAC) until you release the files, so your masters stay with you.
            They can still record what they hear. {link("Let them hear full quality", false)}
          </p>
        )}
        {answers.paid === true && !preview && (
          <p className="rounded-control border border-accent-line bg-accent-surface px-3 py-2 text-sm text-foreground" data-testid="access-line">
            <span aria-hidden="true" className="mr-2 text-accent-text">
              ⚠
            </span>
            Clients hear full quality before they pay. Anyone with the link could save the files from the player.{" "}
            {link("Use a lower-quality preview instead", true)}
          </p>
        )}
        {answers.paid === false && (
          <p className="border-l-2 border-line-strong pl-3 text-sm text-subtle" data-testid="access-line">
            {preview ? (
              <>
                Clients hear a lower-quality preview (192 kbps AAC) until you release the files, so your masters stay with
                you. They can still record what they hear. {link("Let them hear full quality", false)}
              </>
            ) : (
              <>
                Clients hear full quality. Want to keep the masters back until release?{" "}
                {link("Use a lower-quality preview instead", true)}
              </>
            )}
          </p>
        )}
      </div>
      {dl.shown && (
        <div className="flex flex-col gap-2">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p id={ids.downloads} className="text-sm font-medium">
                Allow downloads before release?
              </p>
              <p className="text-sm text-subtle">{dl.hint}</p>
            </div>
            <Switch
              checked={dl.on}
              onCheckedChange={(on) => onChange(setDownloads(answers, on))}
              disabled={disabled || dl.disabled}
              aria-labelledby={ids.downloads}
              data-testid="client-downloads"
              className="shrink-0 disabled:cursor-default disabled:text-faint"
            >
              {dl.on ? "On" : "Off"}
            </Switch>
          </div>
          {dl.on && (
            <p className="rounded-control border border-accent-line bg-accent-surface px-3 py-2 text-sm text-foreground">
              <span aria-hidden="true" className="mr-2 text-accent-text">
                ⚠
              </span>
              Clients can download every track&apos;s current version now, before you release or get paid, and pass it on.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
