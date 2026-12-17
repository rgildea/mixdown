"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, useTransition, type ReactNode, type RefObject } from "react";
import { Button, cx, ErrorText, Input, Switch } from "@/components/ui";
import { answerPaid, downloadsQuestion, setDownloads, setPreview, type AccessAnswers } from "@/lib/access-rules";
import {
  CLIENT_MESSAGE_MAX,
  checkClientMessage,
  checkClosingDate,
  checkLinkPassword,
  closingMoment,
  dayValue,
  lastOpenMoment,
  PASSWORD_MAX,
} from "@/lib/link-rules";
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

type Result = { ok: true } | { ok: false; error: string };
const OK: Result = { ok: true };

/** A Server Action's result, or the words for a request that never got an answer. */
async function reach(action: Promise<Result>): Promise<Result> {
  try {
    return await action;
  } catch {
    return { ok: false, error: "Couldn't reach the server. Try again." };
  }
}

/** The link's own settings before it exists (#619): a draft, sent with Create link like the access answers. */
type LinkDraft = { password: string | null; closesAt: string | null; message: string | null; comments: boolean };
const NO_DRAFT: LinkDraft = { password: null, closesAt: null, message: null, comments: true };

/** How each "This link" row saves: to the link once it exists, else into the draft. */
type RowSaves = {
  password: (password: string) => Promise<Result>;
  closesAt: (at: string | null) => Promise<Result>;
  message: (text: string) => Promise<Result>;
  comments: (on: boolean) => Promise<Result>;
};

// The project's one share link (#20): it covers every track, including ones added later. A Share button in the page
// header (#462/#463) opens it all in a dialog (a bottom sheet under 640 px). The button shows a share icon until the
// project is shared and a green dot while a link is live (#542; its name says so too). A link whose closing date has
// passed (#608, ADR 0028 point 14) isn't live: no dot, and the dialog says it closed.
//
// One view (#619, choice B of the #538 flow review): the link on top with Copy link as the one amber action (Create link
// before there is one, in the same slot, so nothing below moves), then "What clients get before release" (#427) and
// "This link": a one-line row per setting with its value and an action, opening in place. Before the link every row is
// a draft sent with Create link; after it each row saves on its own. Revoke link… sits bottom-left, away from Copy, with
// its own confirm, and leaves a line in the empty slot afterwards.
export function ShareButton({
  projectId,
  projectTitle,
  clientName,
  url,
  linkId,
  message,
  clientsCanComment,
  closesAt,
  passwordOn,
  closed,
  revokedAt,
  filesReleased,
  versionEmails,
  access,
  unpaidDelivery,
  openOnLoad,
  primary = false,
}: {
  projectId: string;
  projectTitle: string;
  /** The client's name from the studio's notes ("J.M."), or null: "Send it to J.M.", "Message to J.M.". */
  clientName: string | null;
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
  /** When the project's last link was revoked, while it has none: the empty slot says so. */
  revokedAt: string | null;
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
  const revokeRef = useRef<HTMLDialogElement>(null);
  const copyRef = useRef<HTMLButtonElement>(null);
  const createRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const hasLink = url !== null && linkId !== null;
  const live = hasLink && !closed;
  const client = clientName ?? "your client";
  // Before a link exists the answers and the link's settings are a draft, sent with Create link.
  const [draft, setDraft] = useState(access);
  const [linkDraft, setLinkDraft] = useState(NO_DRAFT);
  // Rows open in place: while one is, Create link waits, so a typed password or message can't be left behind.
  const [openRows, setOpenRows] = useState<ReadonlySet<string>>(new Set());
  const editingRow = useCallback(
    (row: string) => (open: boolean) =>
      setOpenRows((rows) => {
        if (rows.has(row) === open) return rows;
        const next = new Set(rows);
        if (open) next.add(row);
        else next.delete(row);
        return next;
      }),
    [],
  );
  const [onPasswordEditing, onClosesEditing, onMessageEditing] = useMemo(
    () => [editingRow("password"), editingRow("closes"), editingRow("message")],
    [editingRow],
  );
  const rowOpen = openRows.size > 0;

  function open() {
    setError(null);
    setCopied(false);
    setDraft(access);
    setLinkDraft(NO_DRAFT);
    dialogRef.current?.showModal();
  }

  useEffect(() => {
    if (openOnLoad) dialogRef.current?.showModal();
  }, [openOnLoad]);

  // The button that was pressed goes away when the link appears or goes: keep focus in the slot, on its new action.
  const hadLink = useRef(hasLink);
  useEffect(() => {
    if (hadLink.current === hasLink) return;
    hadLink.current = hasLink;
    if (dialogRef.current?.open) (hasLink ? copyRef : createRef).current?.focus();
  }, [hasLink]);

  async function copy() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setError("Couldn't copy. Select the link and copy it manually.");
    }
  }

  function create() {
    start(async () => {
      setError(null);
      const r = await reach(createShareLink(projectId, { paid: draft.paid, access: draft.access }, linkDraft));
      if (!r.ok) setError(r.error);
    });
  }

  const saves: RowSaves = hasLink
    ? {
        password: (p) => reach(setLinkPassword(projectId, linkId, p)),
        closesAt: (at) => reach(setLinkClosingDate(projectId, linkId, at)),
        message: (text) => reach(saveClientMessage(projectId, linkId, text)),
        comments: (on) => reach(setClientsCanComment(projectId, linkId, on)),
      }
    : {
        password: async (p) => {
          const checked = checkLinkPassword(p);
          if (!checked.ok) return checked;
          setLinkDraft((d) => ({ ...d, password: checked.value }));
          return OK;
        },
        closesAt: async (at) => {
          const checked = checkClosingDate(at, new Date());
          if (!checked.ok) return checked;
          setLinkDraft((d) => ({ ...d, closesAt: checked.value }));
          return OK;
        },
        message: async (text) => {
          const checked = checkClientMessage(text);
          if (!checked.ok) return checked;
          setLinkDraft((d) => ({ ...d, message: checked.value }));
          return OK;
        },
        comments: async (on) => {
          setLinkDraft((d) => ({ ...d, comments: on }));
          return OK;
        },
      };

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
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-3">
            <div>
              <h2 id={titleId} className="text-heading font-semibold">
                Share with your client
              </h2>
              <p className="text-sm text-subtle">
                One link for every track in {projectTitle}, including tracks you add later.
              </p>
            </div>

            {hasLink ? (
              <div className="flex flex-col gap-2">
                <div className="flex gap-3 max-sm:flex-col">
                  <Input
                    readOnly
                    value={url}
                    aria-label="Share link"
                    onFocus={(e) => e.currentTarget.select()}
                    className={cx("w-full min-w-0 flex-1 font-mono text-sm", closed && "text-subtle")}
                  />
                  {/* A closed link isn't worth sending: Copy steps down from the amber action (#538 B4). */}
                  <Button ref={copyRef} variant={closed ? "secondary" : "primary"} onClick={copy}>
                    {copied ? "Copied" : "Copy link"}
                  </Button>
                </div>
                {closed && closesAt ? (
                  <p
                    className="rounded-control border border-accent-line bg-accent-surface px-3 py-2 text-sm text-foreground"
                    data-testid="link-closed"
                  >
                    <span aria-hidden="true" className="mr-2 text-accent-text">
                      ⚠
                    </span>
                    <span className="font-medium">
                      Closed on <LocalDate iso={lastOpenMoment(closesAt)} format="weekday" />.
                    </span>{" "}
                    {clientName ? `${clientName} sees` : "Clients see"} &ldquo;This link closed on{" "}
                    <LocalDate iso={lastOpenMoment(closesAt)} format="day" />
                    &rdquo;. Set a later date or clear it to reopen the same link.
                  </p>
                ) : (
                  <p className="text-xs text-subtle">
                    Send it to {client} in your own email or chat. Mixdown doesn&apos;t send it.
                  </p>
                )}
              </div>
            ) : (
              <div
                className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-dashed border-line-strong px-3 py-2.5"
                data-testid="no-link"
              >
                <p className="min-w-0 flex-1 basis-60 text-sm text-muted">
                  {rowOpen ? (
                    "Save or cancel the row you're editing below, then create the link."
                  ) : revokedAt ? (
                    <>
                      You revoked the old link on <LocalDate iso={revokedAt} format="day" />; anyone who has it sees
                      &ldquo;no longer active&rdquo;.
                    </>
                  ) : draft.paid === null ? (
                    <>No link yet. Answer &ldquo;Get paid&rdquo; below, set anything else you want, then create it.</>
                  ) : (
                    "No link yet. Set anything you want below, then create it."
                  )}
                </p>
                <Button
                  ref={createRef}
                  variant="primary"
                  disabled={pending || draft.paid === null || rowOpen}
                  onClick={create}
                  className="max-sm:w-full"
                >
                  {pending ? "Creating…" : "Create link"}
                </Button>
              </div>
            )}
          </div>

          <div className="-mx-5 border-t border-line" />
          {hasLink ? (
            <LiveAccess key={`${access.paid}-${access.access}`} projectId={projectId} saved={access} unpaidDelivery={unpaidDelivery} />
          ) : (
            <AccessQuestions answers={draft} onChange={setDraft} unpaidDelivery={unpaidDelivery} disabled={pending} />
          )}

          <div className="-mx-5 border-t border-line" />
          {/* Keyed by the link: a new link starts from its own settings, not the old link's or the draft's open rows. */}
          <section key={linkId ?? "draft"} aria-label="This link" className="flex flex-col gap-3">
            <h3 className="font-mono text-xs text-subtle uppercase">This link</h3>
            <PasswordRow
              on={hasLink ? passwordOn : linkDraft.password !== null}
              live={hasLink}
              save={saves.password}
              disabled={pending}
              onEditing={onPasswordEditing}
            />
            <ClosesRow
              closesAt={hasLink ? closesAt : linkDraft.closesAt}
              closed={hasLink && closed}
              filesReleased={filesReleased}
              save={saves.closesAt}
              disabled={pending}
              onEditing={onClosesEditing}
            />
            <MessageRow
              client={client}
              message={hasLink ? message : linkDraft.message}
              save={saves.message}
              disabled={pending}
              onEditing={onMessageEditing}
            />
            <CommentsRow on={hasLink ? clientsCanComment : linkDraft.comments} save={saves.comments} disabled={pending} />
            {hasLink && versionEmails.length > 0 && <VersionEmails projectId={projectId} rows={versionEmails} />}
          </section>

          {error && <ErrorText>{error}</ErrorText>}
          <div className="-mx-5 border-t border-line" />
          <div className="flex flex-wrap items-center justify-between gap-3">
            {hasLink ? (
              <Button variant="danger-link" disabled={pending} onClick={() => revokeRef.current?.showModal()}>
                Revoke link…
              </Button>
            ) : (
              <span />
            )}
            {/* Before a link, nothing is kept: Cancel. Once there is one, every row has saved itself: Done. */}
            <Button onClick={() => dialogRef.current?.close()} disabled={pending}>
              {hasLink ? "Done" : "Cancel"}
            </Button>
          </div>
        </div>
      </dialog>
      {hasLink && <RevokeLinkDialog ref={revokeRef} projectId={projectId} linkId={linkId} client={client} />}
    </>
  );
}

/**
 * The app's own confirm for Revoke link… (#619, finding 5 of the #538 flow review; it was the browser's `confirm()`),
 * opened over the Share dialog. Revoking is final (ADR 0005): a new link is a new address.
 */
function RevokeLinkDialog({
  ref,
  projectId,
  linkId,
  client,
}: {
  ref: RefObject<HTMLDialogElement | null>;
  projectId: string;
  linkId: string;
  client: string;
}) {
  const titleId = useId();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function revoke() {
    start(async () => {
      setError(null);
      const r = await reach(revokeShareLink(projectId, linkId));
      if (r.ok) ref.current?.close();
      else setError(r.error);
    });
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        if (pending) e.preventDefault();
      }}
      onClose={() => setError(null)}
      className="m-auto w-[440px] max-w-[calc(100%-2rem)] rounded-card border border-line-strong bg-surface-raised p-5 text-foreground shadow-popover backdrop:bg-scrim max-sm:mb-0 max-sm:w-full max-sm:max-w-full max-sm:rounded-b-none"
    >
      <div className="flex flex-col gap-3.5">
        <h2 id={titleId} className="text-heading font-semibold">
          Revoke this link?
        </h2>
        <p className="text-muted">
          It stops working right away for every track, and {client} sees &ldquo;This link is no longer active&rdquo;. Audio
          someone already has open can keep playing for up to an hour. A new link is a new address: you send it again.
        </p>
        {error && <ErrorText>{error}</ErrorText>}
        <div className="flex justify-end gap-3 max-sm:flex-col-reverse">
          <Button onClick={() => ref.current?.close()} disabled={pending} className="max-sm:w-full">
            Cancel
          </Button>
          <Button variant="danger" onClick={revoke} disabled={pending} className="max-sm:w-full">
            {pending ? "Revoking…" : "Revoke link"}
          </Button>
        </div>
      </div>
    </dialog>
  );
}

/**
 * A row's in-place editor: open or closed, and back to the row's action when it closes, so a keyboard user isn't
 * dropped at the top of the page (#687, #752) when the field they were in goes away.
 */
function useRowEditor(busy: boolean, onEditing: (open: boolean) => void) {
  const [editing, setEditing] = useState(false);
  // The dialog keeps Create link back while a row is open, so typed text is never dropped (#762 review).
  useEffect(() => {
    onEditing(editing);
    return () => onEditing(false);
  }, [editing, onEditing]);
  const back = useRef(false);
  const actionRef = useRef<HTMLButtonElement>(null);
  // The action is disabled while the save that closed the editor finishes: focus it once it's enabled again.
  useEffect(() => {
    if (editing || busy || !back.current) return;
    back.current = false;
    actionRef.current?.focus();
  }, [editing, busy]);
  return {
    editing,
    open: () => setEditing(true),
    close: () => {
      back.current = true;
      setEditing(false);
    },
    actionRef,
  };
}

/** One "This link" row (#538 B2): the label left, its value and actions right, an editor below when open. */
function Row({
  labelId,
  label,
  value,
  editor,
  testId,
}: {
  labelId: string;
  label: string;
  value: ReactNode;
  editor?: ReactNode;
  testId: string;
}) {
  return (
    <div className="flex flex-col gap-2" data-testid={testId}>
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <p id={labelId} className="text-sm font-medium">
          {label}
        </p>
        {value}
      </div>
      {editor}
    </div>
  );
}

function RowActions({ children }: { children: ReactNode }) {
  return <div className="flex min-w-0 items-baseline gap-3 text-sm">{children}</div>;
}

const rowAction = (
  text: string,
  onClick: () => void,
  {
    label,
    disabled,
    ref,
    danger,
  }: { label?: string; disabled: boolean; ref?: RefObject<HTMLButtonElement | null>; danger?: boolean },
) => (
  <Button ref={ref} variant={danger ? "danger-link" : "link"} size="sm" disabled={disabled} onClick={onClick} aria-label={label}>
    {text}
  </Button>
);

/**
 * "Password" (#428, #538 B2/B3): None · Add, or On · Change · Remove. Add and Change open the field in place, typed in
 * clear with Hide (the studio has to send it on). Nothing reads it back: the database keeps a hash (ADR 0028 point 8).
 * On a live link, adding or changing it asks every client already in to type it on their next visit (point 10).
 */
function PasswordRow({
  on,
  live,
  save,
  disabled,
  onEditing,
}: {
  on: boolean;
  live: boolean;
  save: RowSaves["password"];
  disabled: boolean;
  onEditing: (open: boolean) => void;
}) {
  const ids = { label: useId(), hint: useId(), error: useId() };
  const [value, setValue] = useState("");
  const [hidden, setHidden] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const fieldRef = useRefocusOnError(error, pending);
  const busy = pending || disabled;
  const row = useRowEditor(busy, onEditing);

  function submit(password: string) {
    start(async () => {
      setError(null);
      const r = await save(password);
      if (!r.ok) return setError(r.error);
      setValue("");
      if (row.editing) row.close();
    });
  }

  function edit() {
    setError(null);
    setValue("");
    setHidden(false);
    row.open();
  }

  return (
    <Row
      testId="link-password"
      labelId={ids.label}
      label="Password"
      value={
        !row.editing && (
          <RowActions>
            {on ? (
              <>
                <span className="text-foreground" data-testid="link-password-value">
                  On
                </span>
                {rowAction("Change", edit, { label: "Change the password", disabled: busy, ref: row.actionRef })}
                {rowAction("Remove", () => submit(""), { label: "Remove the password", disabled: busy, danger: true })}
              </>
            ) : (
              <>
                <span className="text-subtle" data-testid="link-password-value">
                  None
                </span>
                {rowAction("Add", edit, { label: "Add a password", disabled: busy, ref: row.actionRef })}
              </>
            )}
          </RowActions>
        )
      }
      editor={
        <>
          {row.editing && (
            <form
              className="flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const checked = checkLinkPassword(value);
                if (!checked.ok) setError(checked.error);
                else if (checked.value === null) setError("Type a password.");
                else submit(checked.value);
              }}
            >
              <div className="flex items-center gap-3">
                <Input
                  ref={fieldRef}
                  type={hidden ? "password" : "text"}
                  required
                  autoFocus
                  value={value}
                  busy={pending}
                  maxLength={PASSWORD_MAX * 2}
                  autoComplete="off"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  onChange={(e) => setValue(e.target.value)}
                  aria-labelledby={ids.label}
                  aria-describedby={error ? `${ids.error} ${ids.hint}` : ids.hint}
                  className="w-full min-w-0 flex-1"
                />
                <Button variant="link" size="sm" onClick={() => setHidden(!hidden)} aria-pressed={hidden}>
                  {hidden ? "Show" : "Hide"}
                </Button>
              </div>
              <p id={ids.hint} className="text-xs text-subtle">
                6 to 64 characters, case-sensitive. Clients type it once in each browser. Use a phrase: a common word can
                be guessed.
                {live &&
                  (on
                    ? " Everyone already in types the new one on their next visit."
                    : " Clients already in type it on their next visit too.")}
              </p>
              <div className="flex items-center gap-3">
                <Button type="submit" disabled={busy || !value}>
                  {pending ? "Saving…" : "Set password"}
                </Button>
                <Button variant="link" onClick={row.close} disabled={pending}>
                  Cancel
                </Button>
              </div>
            </form>
          )}
          {error && (
            <div id={ids.error}>
              <ErrorText>{error}</ErrorText>
            </div>
          )}
        </>
      }
    />
  );
}

/**
 * "Closes" (#608, #538 B2/B4): Never · Set a date, or End of Sun, Dec 20 · Change · Clear, or Closed Tue, Dec 8 ·
 * Change · Clear. Set a date and Change open the browser's own date field in place; the day closes at its end in the
 * studio's time zone.
 */
function ClosesRow({
  closesAt,
  closed,
  filesReleased,
  save,
  disabled,
  onEditing,
}: {
  closesAt: string | null;
  closed: boolean;
  filesReleased: boolean;
  save: RowSaves["closesAt"];
  disabled: boolean;
  onEditing: (open: boolean) => void;
}) {
  const ids = { label: useId(), hint: useId(), error: useId() };
  const [day, setDay] = useState("");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const fieldRef = useRefocusOnError(error, pending);
  const busy = pending || disabled;
  const row = useRowEditor(busy, onEditing);

  function submit(at: string | null) {
    start(async () => {
      setError(null);
      const r = await save(at);
      if (!r.ok) return setError(r.error);
      if (row.editing) row.close();
    });
  }

  function edit() {
    setError(null);
    setDay(closesAt && !closed ? dayValue(new Date(lastOpenMoment(closesAt))) : "");
    row.open();
  }

  return (
    <Row
      testId="link-closes"
      labelId={ids.label}
      label="Closes"
      value={
        !row.editing && (
          <RowActions>
            {closesAt === null ? (
              <>
                <span className="text-subtle">Never</span>
                {rowAction("Set a date", edit, { label: "Set a closing date", disabled: busy, ref: row.actionRef })}
              </>
            ) : (
              <>
                <span className={closed ? "text-accent-text" : "text-foreground"} data-testid="link-closes-value">
                  {closed ? "Closed " : "End of "}
                  <LocalDate iso={lastOpenMoment(closesAt)} format="weekday" />
                </span>
                {rowAction("Change", edit, { label: "Change the closing date", disabled: busy, ref: row.actionRef })}
                {rowAction("Clear", () => submit(null), { label: "Clear the closing date", disabled: busy })}
              </>
            )}
          </RowActions>
        )
      }
      editor={
        <>
          {row.editing && (
            <form
              className="flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const at = closingMoment(day);
                if (!at) setError("Pick a day.");
                else submit(at);
              }}
            >
              <div className="flex flex-wrap items-center gap-3">
                <Input
                  ref={fieldRef}
                  type="date"
                  required
                  autoFocus
                  value={day}
                  min={dayValue(new Date())}
                  onChange={(e) => setDay(e.target.value)}
                  aria-labelledby={ids.label}
                  aria-describedby={error ? `${ids.error} ${ids.hint}` : ids.hint}
                  busy={pending}
                  className="w-auto"
                />
                <Button type="submit" disabled={busy || !day}>
                  {pending ? "Saving…" : "Save date"}
                </Button>
                <Button variant="link" onClick={row.close} disabled={pending}>
                  Cancel
                </Button>
              </div>
              <p id={ids.hint} className="text-xs text-subtle">
                Closes at the end of that day, your time. Clients already in lose access too; change or clear the date to
                reopen the same link.
              </p>
            </form>
          )}
          {filesReleased && (closesAt !== null || row.editing) && (
            <p className="text-xs text-subtle" data-testid="link-closes-files">
              Released files close with the link.
            </p>
          )}
          {error && (
            <div id={ids.error}>
              <ErrorText>{error}</ErrorText>
            </div>
          )}
        </>
      }
    />
  );
}

/**
 * "Message to J.M." (#230, #538 B2): None · Add, or its first words · Edit. It opens in place and saves like the other
 * rows (#619, finding 3: it had its own Save under an open box). Saving it empty removes it.
 */
function MessageRow({
  client,
  message,
  save,
  disabled,
  onEditing,
}: {
  client: string;
  message: string | null;
  save: RowSaves["message"];
  disabled: boolean;
  onEditing: (open: boolean) => void;
}) {
  const ids = { label: useId(), hint: useId(), error: useId() };
  const [text, setText] = useState("");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const busy = pending || disabled;
  const row = useRowEditor(busy, onEditing);
  useEffect(() => {
    if (error && !pending) fieldRef.current?.focus();
  }, [error, pending]);

  function edit() {
    setError(null);
    setText(message ?? "");
    row.open();
  }

  return (
    <Row
      testId="link-message"
      labelId={ids.label}
      label={`Message to ${client}`}
      value={
        !row.editing && (
          <RowActions>
            {message ? (
              <>
                <span className="max-w-64 truncate text-muted max-sm:max-w-40" data-testid="link-message-value">
                  {message}
                </span>
                {rowAction("Edit", edit, { label: "Edit the message", disabled: busy, ref: row.actionRef })}
              </>
            ) : (
              <>
                <span className="text-subtle" data-testid="link-message-value">
                  None
                </span>
                {rowAction("Add", edit, { label: "Add a message", disabled: busy, ref: row.actionRef })}
              </>
            )}
          </RowActions>
        )
      }
      editor={
        <>
          {row.editing && (
            <form
              className="flex flex-col gap-1"
              onSubmit={(e) => {
                e.preventDefault();
                start(async () => {
                  setError(null);
                  const r = await save(text);
                  if (r.ok) row.close();
                  else setError(r.error);
                });
              }}
            >
              <textarea
                ref={fieldRef}
                rows={3}
                autoFocus
                maxLength={CLIENT_MESSAGE_MAX}
                value={text}
                aria-labelledby={ids.label}
                aria-describedby={error ? `${ids.error} ${ids.hint}` : ids.hint}
                aria-invalid={error ? true : undefined}
                aria-busy={pending || undefined}
                placeholder="Who should send the review, what to listen for…"
                onChange={(e) => {
                  if (!pending) setText(e.target.value);
                }}
                className="min-h-16 rounded-control border border-line-strong bg-surface px-3 py-2.5 text-foreground placeholder:text-faint hover:border-line-active focus-visible:border-focus-ring focus-visible:outline-offset-0"
              />
              <div className="flex items-start justify-between gap-3">
                <p id={ids.hint} className="text-xs text-subtle">
                  Shown at the top of the review page, under the project title. Save it empty to remove it.
                </p>
                <span className="shrink-0 font-mono text-xs text-subtle" data-testid="message-count">
                  {text.length} / {CLIENT_MESSAGE_MAX}
                </span>
              </div>
              <div className="mt-1 flex items-center gap-3">
                <Button type="submit" disabled={busy || text.trim() === (message ?? "")}>
                  {pending ? "Saving…" : "Save message"}
                </Button>
                <Button variant="link" onClick={row.close} disabled={pending}>
                  Cancel
                </Button>
              </div>
            </form>
          )}
          {error && (
            <div id={ids.error}>
              <ErrorText>{error}</ErrorText>
            </div>
          )}
        </>
      }
    />
  );
}

/**
 * "Comments and reviews" (#230, #639): one switch for both, saved on change. Shown at once; set back if the save fails.
 */
function CommentsRow({ on, save, disabled }: { on: boolean; save: RowSaves["comments"]; disabled: boolean }) {
  const labelId = useId();
  const [checked, setChecked] = useState(on);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function toggle(next: boolean) {
    setChecked(next);
    start(async () => {
      setError(null);
      const r = await save(next);
      if (!r.ok) {
        setChecked(!next);
        setError(r.error);
      }
    });
  }

  return (
    <Row
      testId="link-comments"
      labelId={labelId}
      label="Comments and reviews"
      value={
        <Switch
          checked={checked}
          onCheckedChange={toggle}
          disabled={pending || disabled}
          aria-labelledby={labelId}
          data-testid="client-comments"
          className="shrink-0"
        >
          {checked ? "On" : "Off"}
        </Switch>
      }
      editor={error && <ErrorText>{error}</ErrorText>}
    />
  );
}

/**
 * "Client emails" (#262 new versions, #456 released files): only once a client has asked (#619, finding 4). Each
 * address with when it was added and a Remove (no confirm: the client can add it again). Revoking the link clears them
 * in the database.
 */
function VersionEmails({ projectId, rows }: { projectId: string; rows: VersionEmailRow[] }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <section aria-label="Client emails" className="flex flex-col gap-2">
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-x-4">
        <h4 className="text-sm font-medium">Client emails</h4>
        <span className="text-sm text-subtle">
          {rows.length} {rows.length === 1 ? "address" : "addresses"}
        </span>
      </div>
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
                  const res = await reach(removeVersionEmail(projectId, r.userId));
                  if (!res.ok) setError(res.error);
                })
              }
            >
              Remove
            </Button>
          </li>
        ))}
      </ul>
      <p className="text-xs text-subtle">
        They get an email when you upload a new version and when you release files. Revoking the link removes them. At
        most 5 per project.
      </p>
      {error && <ErrorText>{error}</ErrorText>}
    </section>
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
      <AccessQuestions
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
  answers,
  onChange,
  unpaidDelivery,
  disabled,
}: {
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

  const title = "What clients get before release";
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
