"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { cx } from "@/components/ui";
import { parseTitle, TEXT_MAX } from "@/lib/project-rules";

const pencil = (
  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M11 2.5l2.5 2.5L6 12.5 3 13l.5-3z" />
  </svg>
);

/**
 * A track's name with a pencil to its right (#137, approved mockup): the pencil turns the name into an input; clicking
 * away or Enter saves (PATCH /api/songs/:id, #72), Esc cancels, and an empty or unchanged name just reverts. The new
 * name shows at once and the page refreshes behind it; if the server refuses, the old name comes back with its error.
 * `href` makes the name a link (another track's row in the sheet); `inputClassName` sizes the input to its context;
 * `below` (the row's duration line) hides while editing, where the hint takes its place. `heading` puts the name (after
 * `prefix`, the track number) in an <h2>, with the pencil beside it rather than inside, so the heading reads as the name.
 * One save at a time: the pencil waits for the last PATCH to answer, so responses can't land out of order.
 */
export function TrackTitle({
  songId,
  title,
  href,
  className,
  inputClassName,
  below,
  heading = false,
  prefix,
}: {
  songId: string;
  title: string;
  href?: string;
  className?: string;
  inputClassName?: string;
  below?: ReactNode;
  heading?: boolean;
  prefix?: ReactNode;
}) {
  const router = useRouter();
  // The name just saved, shown until the server's `title` changes (the refresh lands, or someone else renames).
  const [saved, setSaved] = useState<{ over: string; value: string } | null>(null);
  const shown = saved && saved.over === title ? saved.value : title;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(title);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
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

  function finish(focusPencil: boolean) {
    setEditing(false);
    if (focusPencil) requestAnimationFrame(() => pencilRef.current?.focus());
  }

  async function save() {
    if (cancelled.current) return;
    const parsed = parseTitle(draft, "Track title");
    if (!parsed.ok || parsed.value === shown) return finish(false);
    setSaved({ over: title, value: parsed.value });
    finish(false);
    let r: { ok: true } | { ok: false; error: string };
    setSaving(true);
    try {
      const res = await fetch(`/api/songs/${songId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: parsed.value }),
      });
      r = (await res.json()) as typeof r;
    } catch {
      r = { ok: false, error: "Couldn't reach the server. Try again." };
    }
    setSaving(false);
    if (!r.ok) {
      setSaved(null);
      return setError(r.error);
    }
    router.refresh();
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
          <Link href={href} className={cx("truncate", className)}>
            {shown}
          </Link>
        ) : (
          <span className={cx("truncate", className)}>{shown}</span>
        )}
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
      </span>
      {below}
      {error && <span role="status" className="mt-1 block text-xs text-danger">{error}</span>}
    </span>
  );
}
