"use client";

import Link from "next/link";
import { useEffect, useId, useOptimistic, useRef, useState, useTransition, type ReactNode } from "react";
import { renameTrack } from "@/app/project-actions";
import { cx } from "@/components/ui";
import { carryPlayback, opensHere } from "@/components/transport";
import { parseTitle, TEXT_MAX } from "@/lib/project-rules";

/**
 * "Rename…" in a track row's ⋯ menu (#464): rows have no pencil, so the selected track's heading opens its rename field.
 * The row first selects its track (a navigation), so the request waits here until that track's heading mounts; for the
 * track already selected, the `mixdown:rename-track` window event reaches the heading at once.
 */
let pendingRename: string | null = null;
const RENAME_EVENT = "mixdown:rename-track";
export function requestRename(trackId: string) {
  pendingRename = trackId;
  window.dispatchEvent(new CustomEvent<string>(RENAME_EVENT, { detail: trackId }));
}

const pencil = (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M11 2.5l2.5 2.5L6 12.5 3 13l.5-3z" />
  </svg>
);

/**
 * A track's name with a pencil to its right (#137, approved mockup): the pencil turns the name into an input; clicking
 * away or Enter saves (a Server Action that refreshes the page, ADR 0022), Esc cancels, and an empty or unchanged name
 * just reverts. The new name shows at once (`useOptimistic`) until the refreshed page brings it; if the server refuses,
 * the old name comes back with its error.
 * `href` makes the name a link (another track's row in the sheet); `inputClassName` sizes the input to its context;
 * `below` (the row's duration line) hides while editing, where the hint takes its place. `heading` puts the name (after
 * `prefix`, the track number) in an <h2>, with the pencil beside it rather than inside, so the heading reads as the name.
 * One save at a time: the pencil waits for the last save to answer, so they can't land out of order.
 * The track sheet's rows pass `pencil={false}` (#464): they rename through their ⋯ menu, which opens the heading's.
 */
export function TrackTitle({
  trackId,
  title,
  href,
  className,
  inputClassName,
  below,
  heading = false,
  prefix,
  pencil: showPencil = true,
  carry = false,
}: {
  trackId: string;
  title: string;
  href?: string;
  className?: string;
  inputClassName?: string;
  below?: ReactNode;
  heading?: boolean;
  prefix?: ReactNode;
  pencil?: boolean;
  /** The link opens a track with a mix: playback carries over into it (#629). A track with none has no player to take it. */
  carry?: boolean;
}) {
  const [shown, setShown] = useOptimistic(title);
  const [saving, startSaving] = useTransition();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(title);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const pencilRef = useRef<HTMLButtonElement>(null);
  const cancelled = useRef(false);
  const hintId = useId();

  useEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  function start() {
    setDraft(shown);
    setError(null);
    cancelled.current = false;
    setEditing(true);
  }

  // The heading answers a row's "Rename…" (#464): at once for this track, or once it mounts after the row selected it.
  const startRef = useRef(start);
  useEffect(() => {
    startRef.current = start;
  });
  useEffect(() => {
    if (!heading) return;
    const open = () => {
      if (pendingRename !== trackId) return;
      pendingRename = null;
      startRef.current();
    };
    // A request for another track that never got selected (the user went elsewhere first) is dropped, so it can't open
    // that track's field unasked later.
    if (pendingRename && pendingRename !== trackId) pendingRename = null;
    open();
    const onEvent = () => open();
    window.addEventListener(RENAME_EVENT, onEvent);
    return () => window.removeEventListener(RENAME_EVENT, onEvent);
  }, [heading, trackId]);

  function finish(focusPencil: boolean) {
    setEditing(false);
    if (focusPencil) requestAnimationFrame(() => pencilRef.current?.focus());
  }

  function save() {
    if (cancelled.current) return;
    const parsed = parseTitle(draft, "Track title");
    if (!parsed.ok || parsed.value === shown) return finish(false);
    finish(false);
    startSaving(async () => {
      setShown(parsed.value);
      const r = await renameTrack({ trackId, title: parsed.value }).catch(() => ({ ok: false as const, error: "Couldn't reach the server. Try again." }));
      if (!r.ok) setError(r.error);
    });
  }

  if (editing) {
    return (
      <span className={cx("block", heading && "flex items-baseline")}>
        {prefix}
        <span className="block min-w-0 flex-1">
        <input
          ref={inputRef}
          aria-label="Track name"
          aria-describedby={hintId}
          maxLength={TEXT_MAX}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              inputRef.current?.blur();
            } else if (e.key === "Escape") {
              e.preventDefault();
              cancelled.current = true;
              finish(true);
            }
          }}
          className={cx(
            "h-8 w-full max-w-[360px] rounded-control border border-focus-ring bg-surface px-2.5 text-foreground",
            inputClassName,
          )}
        />
        <span id={hintId} className="mt-1 block text-xs text-subtle">
          Saves when you click away or press Enter · Esc cancels
        </span>
        </span>
      </span>
    );
  }

  return (
    <span className="block min-w-0">
      <span className="flex min-w-0 items-center gap-1.5">
        {heading ? (
          <h2 className={cx("flex min-w-0 items-baseline", className)}>
            {prefix}
            <span className="truncate">{shown}</span>
          </h2>
        ) : href ? (
          // Like the player's Next (#629, as on the review link, #626): playback carries on into the track and the page
          // stays where it is.
          <Link
            href={href}
            scroll={false}
            onClick={(e) => {
              if (carry && opensHere(e)) carryPlayback();
            }}
            className={cx("truncate", className)}
          >
            {shown}
          </Link>
        ) : (
          <span className={cx("truncate", className)}>{shown}</span>
        )}
        {showPencil && (
        <button
          ref={pencilRef}
          type="button"
          onClick={start}
          disabled={saving}
          aria-label={`Rename ${shown}`}
          title="Rename track"
          className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-control disabled:cursor-default disabled:opacity-50 text-subtle hover:bg-surface-raised hover:text-foreground hover:ring-1 hover:ring-line-strong hover:ring-inset"
        >
          {pencil}
        </button>
        )}
      </span>
      {below}
      {error && <span role="status" className="mt-1 block text-xs text-danger">{error}</span>}
    </span>
  );
}
