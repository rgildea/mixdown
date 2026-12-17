import "client-only";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { Button, cx, ErrorText } from "@/components/ui";
import { changeComment, deleteComment } from "@/app/comment-actions";
import { checkBody, formatCommentTime, MAX_BODY, type CommentRow } from "@/lib/comment-rules";

type Actions = { edit: boolean; resolve: boolean; delete: boolean };

/** "Nov 23, 2026, 2:02 PM" in the viewer's own time zone, for the "edited" tooltip. */
function localDateTime(iso: string) {
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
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
  versionTag,
}: {
  c: CommentRow;
  active: boolean;
  actions: Actions;
  onSelect: () => void;
  /** Resolve, Reopen or Delete sent: the list notes the comments around this one, for focus if it goes (#687). */
  onStart: () => void;
  /** That change worked (the page has refreshed with it). */
  onDone: (change: "resolved" | "reopened" | "deleted") => void;
  /** The comment's version ("v2"), shown first where the list mixes versions (Open, #102). */
  versionTag?: string;
}) {
  const [mode, setMode] = useState<"view" | "edit" | "confirm">("view");
  const [draft, setDraft] = useState(c.body);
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

  // A disabled button can't take focus, so this waits for the change to finish too.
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
    setDraft(c.body);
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
  const hasActions = actions.edit || actions.resolve || actions.delete;

  return (
    <li
      data-comment-id={c.id}
      data-resolved={resolved ? "" : undefined}
      tabIndex={-1}
      className={cx(
        "flex flex-col gap-1 px-4 py-3 focus-visible:-outline-offset-2 [&+&]:border-t [&+&]:border-line",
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
        {c.at_ms !== null ? (
          <button
            type="button"
            onClick={onSelect}
            aria-label={`Seek to ${formatCommentTime(c.at_ms, c.end_ms)}`}
            className={cx(
              "cursor-pointer rounded-marker px-1.5 py-px font-mono text-xs font-medium leading-4 hover:ring-1 hover:ring-inset",
              resolved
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
        <span className={cx("font-medium", resolved && "text-muted")}>{c.author_name}</span>
        {c.author_is_studio && (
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
            <Button type="submit" disabled={pending || trimmed === "" || trimmed === c.body}>
              {pending ? "Saving…" : "Save"}
            </Button>
            <Button variant="link" size="sm" onClick={cancel} disabled={pending}>
              Cancel
            </Button>
            <span className="ml-auto hidden text-xs text-subtle sm:inline">⌘/Ctrl+Enter to save · Esc cancels</span>
          </div>
        </form>
      ) : (
        <p className={cx("whitespace-pre-wrap break-words", resolved && "text-muted")}>{c.body}</p>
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
            Delete this comment for everyone? This can&apos;t be undone.
          </p>
          <Button ref={confirmRef} variant="danger" onClick={remove} disabled={pending} aria-describedby={questionId}>
            {pending ? "Deleting…" : "Delete"}
          </Button>
          <Button variant="link" size="sm" onClick={cancel} disabled={pending}>
            Cancel
          </Button>
        </div>
      )}

      {mode === "view" && hasActions && (
        <div className="mt-0.5 flex gap-4">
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
              disabled={pending}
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
    </li>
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
