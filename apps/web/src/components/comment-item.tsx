import "client-only";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { LoopIcon } from "@/components/loop-icon";
import { CommentAvatar } from "@/components/comment-avatar";
import { authorKey, type Avatar } from "@/lib/avatar-rules";
import { Button, cx, ErrorText, Input, Tag } from "@/components/ui";
import { changeComment, deleteComment, postComment } from "@/app/comment-actions";
import { checkBody, formatCommentTime, isNewReply, MAX_BODY, MAX_NAME, RESOLVE_INVITE, type CommentRow } from "@/lib/comment-rules";
import { relativeAge } from "@/lib/project-rules";

type Actions = { reply: boolean; edit: boolean; resolve: boolean; delete: boolean };

/** A thread's replies and what replying needs (#266): set on a top-level comment only. */
export type Thread = {
  replies: readonly CommentRow[];
  /** The actions on each reply (its author's Edit and Delete). */
  replyActions: (r: CommentRow) => Actions;
  trackId: string;
  versionId: string;
  /** The name replies post under; "" asks for one in the reply box, as the composer does (#634). */
  commenterName: string;
  /** The client's own comment that the studio has answered: invite them to resolve it ("author confirms"). */
  invite: boolean;
};

/** A range comment's loop control (#548): `on` while the player loops its range. */
export type CommentLoop = { on: boolean; onToggle: () => void };

/** "Nov 23, 2026, 2:02 PM" in the viewer's own time zone, for the "edited" tooltip. */
function localDateTime(iso: string) {
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** A reply's time (#266 design): "40 min ago", or the date once it's over a week old. */
function replyAge(iso: string) {
  return relativeAge(iso, Date.now()) ?? new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" });
}

/**
 * One comment in the list (#46), with its actions (ADR 0013; mockup A, #121/#122/#115): Edit · Resolve (or Reopen)
 * · Delete as link buttons under the body, only where `actions` allows. Edit swaps the body for a box in place
 * (Save / Cancel, ⌘/Ctrl+Enter saves, Esc cancels); Delete asks in the row, no dialog. Each change is a Server Action
 * that refreshes the page (ADR 0022), so the row comes back from the server; the player keeps playing through it.
 * Keyboard focus never drops to the top of the page (#687): closing the edit box or the confirm returns it to the
 * button that opened them, and the list moves it on when the comment changes or goes.
 */
export function CommentItem({
  c,
  active,
  actions,
  onSelect,
  onStart,
  onDone,
  loop,
  avatars,
  versionTag,
  thread,
  isNew = false,
}: {
  c: CommentRow;
  active: boolean;
  actions: Actions;
  onSelect: () => void;
  /** Resolve, Reopen or Delete sent: the list notes the comments around this one, for focus if it goes (#687). */
  onStart: () => void;
  /** That change worked (the page has refreshed with it). */
  onDone: (change: "resolved" | "reopened" | "deleted") => void;
  /** Loops this range comment's stretch (#548); null where it can't (a point, a reply, past the end of the version playing). */
  loop?: CommentLoop | null;
  /** Everyone's letters and colour, by `authorKey` (#741). */
  avatars: Readonly<Record<string, Avatar>>;
  /** The comment's version ("v2"), shown first where the list mixes versions (Open, #102). */
  versionTag?: string;
  /** A top-level comment's thread (#266); none for a reply. */
  thread?: Thread;
  /** A reply posted after its thread was resolved (#266). */
  isNew?: boolean;
}) {
  const [mode, setMode] = useState<"view" | "edit" | "confirm">("view");
  const [draft, setDraft] = useState(c.body ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const textRef = useRef<HTMLTextAreaElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const editRef = useRef<HTMLButtonElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  // The button to take focus back to once the action row is back and enabled (#687): the one that opened the edit
  // box or the confirm, or Resolve / Reopen after it worked.
  const refocus = useRef<"edit" | "confirm" | "toggle" | null>(null);
  const questionId = useId();
  const resolved = c.resolved_at !== null;
  const reply = c.parent_id !== null;
  const deleted = c.deleted_at !== null;
  // None on a deleted comment, whose author is gone, or for a first comment posted while the page was loading.
  const avatar = deleted ? undefined : avatars[authorKey(c)];
  const [replying, setReplying] = useState(false);
  const replyRef = useRef<HTMLButtonElement>(null);

  // Edit opens with the cursor at the end; the confirm strip takes focus so Esc cancels it.
  useEffect(() => {
    if (mode === "edit") {
      const t = textRef.current;
      t?.focus();
      t?.setSelectionRange(t.value.length, t.value.length);
    } else if (mode === "confirm") {
      confirmRef.current?.focus();
    }
  }, [mode]);

  // Edit and Delete are disabled during a change and can't take focus, so this waits for it to finish too.
  useEffect(() => {
    if (mode !== "view" || pending || !refocus.current) return;
    const el = { edit: editRef, confirm: deleteRef, toggle: toggleRef }[refocus.current].current;
    refocus.current = null;
    if (el) focusIfLost(el);
  }, [mode, pending]);

  function open(next: "edit" | "confirm") {
    refocus.current = next;
    setMode(next);
  }

  function cancel() {
    setMode("view");
    setDraft(c.body ?? "");
    setError(null);
  }

  /** Runs one change; `then` runs when it worked (the page has already refreshed with it). */
  function send(change: () => Promise<{ ok: true } | { ok: false; error: string }>, then: () => void) {
    start(async () => {
      setError(null);
      try {
        const r = await change();
        if (!r.ok) setError(r.error);
        else then();
      } catch {
        setError("Couldn't reach the server. Try again.");
      }
    });
  }

  function save() {
    const checked = checkBody(draft);
    if ("error" in checked || checked.body === c.body || pending) return;
    send(() => changeComment({ commentId: c.id, action: "edit", body: checked.body }), () => setMode("view"));
  }

  function toggleResolved() {
    onStart();
    send(() => changeComment({ commentId: c.id, action: resolved ? "reopen" : "resolve" }), () => {
      refocus.current = "toggle";
      onDone(resolved ? "reopened" : "resolved");
    });
  }

  function remove() {
    onStart();
    send(() => deleteComment({ commentId: c.id }), () => onDone("deleted"));
  }

  const trimmed = draft.trim();
  const hasActions = actions.reply || actions.edit || actions.resolve || actions.delete;

  return (
    <li
      data-comment-id={c.id}
      data-resolved={resolved ? "" : undefined}
      data-reply={reply ? "" : undefined}
      tabIndex={-1}
      className={cx(
        "flex flex-col gap-1 focus-visible:-outline-offset-2",
        reply ? "py-2" : "px-4 py-3 [&+&]:border-t [&+&]:border-line",
        active && "bg-accent-surface",
      )}
    >
      <div className="flex flex-wrap items-baseline gap-2">
        {versionTag && (
          <span
            data-testid="comment-version"
            className="rounded-control bg-surface-raised px-[5px] py-px font-mono text-[11px] leading-4 text-subtle ring-1 ring-line ring-inset"
          >
            {versionTag}
          </span>
        )}
        {reply ? null : c.at_ms !== null ? (
          <button
            type="button"
            onClick={onSelect}
            aria-label={`Seek to ${formatCommentTime(c.at_ms, c.end_ms)}`}
            className={cx(
              "cursor-pointer rounded-marker px-1.5 py-px font-mono text-xs font-medium leading-4 hover:ring-1 hover:ring-inset",
              resolved || deleted
                ? "bg-surface-raised text-subtle hover:ring-line"
                : "bg-accent-surface text-accent-text hover:ring-accent-line",
            )}
          >
            {formatCommentTime(c.at_ms, c.end_ms)}
          </button>
        ) : (
          <span className="rounded-marker bg-surface-raised px-1.5 py-px text-xs font-medium leading-4 text-subtle">
            Whole mix
          </span>
        )}
        {loop && c.at_ms !== null && (
          // 24 px to press, with the margins taken back so the row's height stays its text's.
          <button
            type="button"
            aria-label={`Loop ${formatCommentTime(c.at_ms, c.end_ms)}`}
            title={`Loop ${formatCommentTime(c.at_ms, c.end_ms)}`}
            aria-pressed={loop.on}
            onClick={loop.onToggle}
            data-testid="comment-loop"
            className={cx(
              "-my-1 inline-flex size-6 shrink-0 cursor-pointer items-center justify-center self-center rounded-control",
              loop.on
                ? "bg-accent-surface text-accent-text ring-1 ring-accent-line ring-inset"
                : "text-subtle hover:bg-surface-raised hover:text-foreground",
            )}
          >
            <LoopIcon size={14} />
          </button>
        )}
        {avatar && <CommentAvatar avatar={avatar} />}
        {deleted ? (
          <span className="text-sm text-subtle">Comment deleted</span>
        ) : (
          <span className={cx("font-medium", resolved && "text-muted")}>{c.author_name}</span>
        )}
        {reply && (
          // Each reply says whose side wrote it (RG, #266), from the database like the Studio tag.
          <Tag className="min-h-0 py-px" title={c.author_is_studio ? "Posted by the studio" : "Posted by the client"}>
            {c.author_is_studio ? "Studio" : "Client"}
          </Tag>
        )}
        {reply && (
          <span className="text-xs text-subtle" title={localDateTime(c.created_at)} suppressHydrationWarning>
            {replyAge(c.created_at)}
          </span>
        )}
        {isNew && (
          <Tag tone="accent" className="min-h-0 py-px" title="Posted after the comment was resolved">
            New
          </Tag>
        )}
        {!reply && !deleted && c.author_is_studio && (
          // From the database (ADR 0011), never from the name: a client can type the engineer's name but can't
          // get this tag.
          <span
            title="Posted by the studio"
            className="rounded-control bg-surface-raised px-1.5 py-px text-xs font-medium leading-4 text-subtle ring-1 ring-line ring-inset"
          >
            Studio
          </span>
        )}
        {c.edited_at && (
          <span className="text-xs text-subtle" title={`Edited ${localDateTime(c.edited_at)}`} suppressHydrationWarning>
            · edited
          </span>
        )}
        {resolved && (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-subtle" data-testid="resolved-flag">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true" className="self-center">
              <path d="M3.5 8.5l3 3 6-7" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            {c.resolved_by_name ? `Resolved by ${c.resolved_by_name}` : "Resolved"}
          </span>
        )}
      </div>

      {mode === "edit" ? (
        <form
          aria-label="Edit comment"
          className="flex flex-col gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <div className="mt-0.5 flex flex-col rounded-control border border-line-active bg-surface px-3 py-2.5 focus-within:border-focus-ring">
            <textarea
              ref={textRef}
              aria-label="Comment text"
              rows={2}
              maxLength={MAX_BODY}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  save();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  cancel();
                }
              }}
              className="min-h-11 resize-y bg-transparent text-foreground"
            />
          </div>
          <div className="mt-1.5 flex items-center gap-3">
            <Button type="submit" busy={pending} disabled={trimmed === "" || trimmed === c.body}>
              {pending ? "Saving…" : "Save"}
            </Button>
            <Button variant="link" size="sm" onClick={cancel} disabled={pending}>
              Cancel
            </Button>
            <span className="ml-auto hidden text-xs text-subtle sm:inline">⌘/Ctrl+Enter to save · Esc cancels</span>
          </div>
        </form>
      ) : (
        c.body !== null && <p className={cx("whitespace-pre-wrap break-words", resolved && "text-muted")}>{c.body}</p>
      )}

      {mode === "confirm" && (
        <div
          className="mt-1.5 flex flex-wrap items-center gap-3 rounded-control bg-danger-surface px-3 py-2.5 ring-1 ring-danger-line ring-inset"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              cancel();
            }
          }}
        >
          <p id={questionId} className="min-w-44 flex-1 text-sm text-danger-strong">
            Delete this {reply ? "reply" : "comment"} for everyone? This can&apos;t be undone.
          </p>
          <Button ref={confirmRef} variant="danger" onClick={remove} busy={pending} aria-describedby={questionId}>
            {pending ? "Deleting…" : "Delete"}
          </Button>
          <Button variant="link" size="sm" onClick={cancel} disabled={pending}>
            Cancel
          </Button>
        </div>
      )}

      {mode === "view" && thread?.invite && !resolved && (
        <p className="text-sm text-muted" data-testid="resolve-invite">
          {RESOLVE_INVITE}
        </p>
      )}

      {mode === "view" && hasActions && (
        <div className="mt-0.5 flex gap-4">
          {actions.reply && thread && (
            <Button
              ref={replyRef}
              variant="subtle-link"
              size="sm"
              onClick={() => setReplying(true)}
              disabled={pending || replying}
              aria-expanded={replying}
            >
              Reply
            </Button>
          )}
          {actions.edit && (
            <Button ref={editRef} variant="subtle-link" size="sm" onClick={() => open("edit")} disabled={pending}>
              Edit
            </Button>
          )}
          {actions.resolve && (
            <Button
              ref={toggleRef}
              variant="subtle-link"
              size="sm"
              onClick={toggleResolved}
              busy={pending}
              data-focus="toggle"
            >
              {resolved ? "Reopen" : "Resolve"}
            </Button>
          )}
          {actions.delete && (
            <Button ref={deleteRef} variant="danger-link" size="sm" onClick={() => open("confirm")} disabled={pending}>
              Delete
            </Button>
          )}
        </div>
      )}
      {error && <ErrorText>{error}</ErrorText>}

      {thread && (thread.replies.length > 0 || replying) && (
        // Replies show open, indented behind a rule (#266 design, R1): threads here are one to three replies.
        <div className="mt-1.5 ml-1 flex flex-col border-l border-line-strong pl-4">
          {thread.replies.length > 0 && (
            <ol aria-label={`Replies to ${deleted ? "a deleted comment" : c.author_name}`} className="flex flex-col">
              {thread.replies.map((r) => (
                <CommentItem
                  key={r.id}
                  c={r}
                  active={false}
                  actions={thread.replyActions(r)}
                  onSelect={onSelect}
                  onStart={onStart}
                  onDone={onDone}
                  avatars={avatars}
                  isNew={isNewReply(r, c)}
                />
              ))}
            </ol>
          )}
          {replying && (
            <ReplyBox
              parent={c}
              thread={thread}
              onClose={() => {
                setReplying(false);
                // Back to Reply, which shows again a render later.
                requestAnimationFrame(() => replyRef.current && focusIfLost(replyRef.current));
              }}
            />
          )}
        </div>
      )}
    </li>
  );
}

/**
 * The reply box (#266 design, R1): a plain text area at the thread's end, Send reply and Cancel, and "Replying to J.M. ·
 * no timestamp". No timestamp pill, and seeking never adds one (#46's rule): a reply sits under its parent's pin.
 * A client who hasn't given a name yet gives it here, once (#634).
 */
function ReplyBox({ parent, thread, onClose }: { parent: CommentRow; thread: Thread; onClose: () => void }) {
  const [text, setText] = useState("");
  const [typedName, setTypedName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ids = { name: useId(), hint: useId() };
  const textRef = useRef<HTMLTextAreaElement>(null);
  const name = thread.commenterName || typedName;

  useEffect(() => {
    if (thread.commenterName) textRef.current?.focus();
  }, [thread.commenterName]);

  function send() {
    if (pending) return;
    const checked = checkBody(text);
    if ("error" in checked) return setError(checked.error);
    if (name.trim() === "") return setError("Enter your name to post.");
    start(async () => {
      setError(null);
      try {
        const r = await postComment({
          trackId: thread.trackId,
          versionId: thread.versionId,
          atMs: null,
          parentId: parent.id,
          body: checked.body,
          authorName: name,
        });
        if (!r.ok) setError(r.error);
        else onClose();
      } catch {
        setError("Couldn't reach the server. Try again.");
      }
    });
  }

  return (
    <form
      aria-label={`Reply to ${parent.deleted_at ? "a deleted comment" : parent.author_name}`}
      className="flex flex-col gap-1.5 pt-2"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      {!thread.commenterName && (
        <div className="flex flex-col gap-1">
          <label htmlFor={ids.name} className="text-sm font-medium">
            Your name (required)
          </label>
          <Input
            id={ids.name}
            value={typedName}
            maxLength={MAX_NAME}
            autoComplete="name"
            autoFocus
            onChange={(e) => {
              setTypedName(e.target.value);
              setError(null);
            }}
            className="w-full max-w-xs"
          />
        </div>
      )}
      <div className="flex flex-col rounded-control border border-line-active bg-surface px-3 py-2.5 focus-within:border-focus-ring">
        <textarea
          ref={textRef}
          aria-label="Reply text"
          aria-describedby={ids.hint}
          rows={2}
          maxLength={MAX_BODY}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              send();
            } else if (e.key === "Escape") {
              e.preventDefault();
              onClose();
            }
          }}
          className="min-h-11 resize-y bg-transparent text-foreground"
        />
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-3">
        <Button type="submit" busy={pending} disabled={text.trim() === ""}>
          {pending ? "Sending…" : "Send reply"}
        </Button>
        <Button variant="link" size="sm" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <span id={ids.hint} className="ml-auto text-xs text-subtle">
          Replying to {parent.deleted_at ? "a deleted comment" : parent.author_name} · no timestamp
        </span>
      </div>
      {error && <ErrorText>{error}</ErrorText>}
    </form>
  );
}

/**
 * Focuses `el` if keyboard focus was lost (on the page body, where a removed or disabled button leaves it), so a change
 * that lands late never takes focus from wherever the person has moved on to (#687).
 */
export function focusIfLost(el: HTMLElement) {
  const now = document.activeElement;
  if (!now || now === document.body) el.focus();
}
