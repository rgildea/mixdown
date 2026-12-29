import "client-only";
import { useEffect, useRef, useState, useTransition } from "react";
import { Button, Card, cx, ErrorText, Switch } from "@/components/ui";
import { ExportComments } from "@/components/export-comments";
import { CommentItem, focusIfLost, type CommentLoop } from "@/components/comment-item";
import type { Avatar } from "@/lib/avatar-rules";
import type { NewMix } from "@/lib/new-mix-rules";
import { exportGroups } from "@/lib/marker-rules";
import { changeComment, resolveAllComments } from "@/app/comment-actions";
import {
  commentActions,
  isTopLevel,
  openThreadCount,
  repliesByParent,
  commentGroups,
  commentViewCounts,
  showsCommentViews,
  elsewhereNote,
  formatCommentTime,
  openComments,
  type CommentRow,
  type CommentView,
  type ViewVersion,
} from "@/lib/comment-rules";

/** How long a comment resolved from Open stays, with Undo, before it's gone (mockup 102-a-open). */
const LINGER_MS = 5000;
/** Between the parts of a version's label: a no-break space first, which a truncated part's start doesn't drop. */
const SEP = "\u00a0· ";
const FADE_MS = 500;

type Version = ViewVersion & { name: string };

/**
 * The Comments card (#46, #102 mockup A): a switch on its header between This version (the version in the player, the
 * default), All versions (grouped by version, newest first) and Open (every unresolved comment, a to-do list). Pins on
 * the waveform stay the player's version's only; a comment's time seeks the version in the player, whatever version
 * it's on. The switch shows only once the views can differ (#700). Show resolved (#115), right under the switch, works
 * in This version and All versions. The view is remembered for the page view only.
 * When a comment leaves the list (deleted, resolved out of view, or its Undo line gone), keyboard focus moves to the
 * next comment, else the previous one, else the Comments heading (#687).
 * Replies (#266) show open under their comment in every view; the views and counts list threads. The studio gets
 * Resolve all on the version in the player once it has two or more open comments.
 * The studio's Export… (#430) saves the comments on show, as markers for a DAW or a text list.
 * Back to a new mix (#927), a client finds the comments the studio answered above This version's, under their own version,
 * until they resolve them or review the new mix. The counts don't change: they still belong to the earlier version.
 */
export function CommentList({
  versions,
  byVersion,
  avatars,
  playerVersionId,
  currentId,
  viewer,
  trackId,
  trackTitle,
  commenterName,
  showResolved,
  onShowResolved,
  activeId,
  onSelect,
  loopFor,
  onDeleted,
  newMix,
  className,
}: {
  versions: readonly Version[];
  byVersion: Readonly<Record<string, readonly CommentRow[]>>;
  /** Everyone's letters and colour, by `authorKey` (#741). */
  avatars: Readonly<Record<string, Avatar>>;
  /** The version on screen in the player. */
  playerVersionId: string;
  /** The track's current version (#90): tagged in the group labels, and decides a client's Resolve (#249). */
  currentId: string;
  viewer: { id: string | null; moderator: boolean; closed: boolean };
  trackId: string;
  /** Names the exported file (#430). */
  trackTitle: string;
  /** The name a reply posts under (#266); "" while a client hasn't given one. */
  commenterName: string;
  showResolved: boolean;
  onShowResolved: (on: boolean) => void;
  activeId: string | null;
  onSelect: (c: CommentRow) => void;
  /** A comment's loop control (#548), null where it has no range to loop. */
  loopFor: (c: CommentRow) => CommentLoop | null;
  onDeleted: (id: string) => void;
  /** A returning client's new mix (#927): their answered comments on earlier versions lead This version. */
  newMix?: NewMix;
  /** The two-pane layout's sticky, scrolling pane (#471). */
  className?: string;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [picked, setView] = useState<CommentView>("version");
  // #687: where focus goes next, the first enabled match (else the heading, if `orHeading`), and the comments around
  // each one being changed, noted when the change starts, while it's still on screen. A target can show up a render
  // or two after the change (the refreshed page comes in on its own), so every render tries until one is there.
  // Picking another view drops it.
  const focusTo = useRef<{ selectors: readonly string[]; orHeading: boolean; leaving?: string } | null>(null);
  const around = useRef(new Map<string, string[]>());
  useEffect(() => {
    const want = focusTo.current;
    if (!want) return;
    // The button pressed keeps focus while it saves (#759): wait until it goes with its row.
    if (want.leaving && listRef.current?.querySelector(rowSelector(want.leaving))?.contains(document.activeElement)) return;
    const el =
      want.selectors
        .map((s) => listRef.current?.querySelector<HTMLElement>(s))
        .find((e) => e && !(e instanceof HTMLButtonElement && e.disabled)) ??
      (want.orHeading ? headingRef.current : null);
    if (!el) return;
    focusTo.current = null;
    focusIfLost(el);
  });
  // Comments resolved from Open a moment ago: they stay, as an Undo line, until they fade out.
  const [leaving, setLeaving] = useState<ReadonlyMap<string, "shown" | "fading">>(new Map());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>[]>());
  useEffect(() => {
    const all = timers.current;
    return () => all.forEach((ts) => ts.forEach(clearTimeout));
  }, []);

  // Clicking a pin selects its comment in the list too.
  useEffect(() => {
    if (activeId) listRef.current?.querySelector(`[data-comment-id="${activeId}"]`)?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  const player = versions.find((v) => v.id === playerVersionId);
  const counts = commentViewCounts(byVersion, versions, playerVersionId);
  // Without the switch (one version, nothing resolved) every view lists the same comments: This version stands.
  const switchable = showsCommentViews(byVersion, versions);
  const view = switchable ? picked : "version";
  // The lists are threads: top-level comments, each with its replies under it (#266).
  const replies = repliesByParent(versions.flatMap((v) => byVersion[v.id] ?? []));
  const here = (byVersion[playerVersionId] ?? []).filter(isTopLevel);
  const everything = versions.flatMap((v) => byVersion[v.id] ?? []).filter(isTopLevel);

  /**
   * Selectors for the comments after `id`, then before it, nearest first, in list order: only rows that take focus,
   * not a "Resolved … Undo" line.
   */
  function neighbours(id: string) {
    const ids = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-comment-id]") ?? [])].map(
      (e) => e.dataset.commentId!, // the selector picks only rows that have it
    );
    const i = ids.indexOf(id);
    return [...ids.slice(i + 1), ...ids.slice(0, i).reverse()].map((n) => `${rowSelector(n)}[tabindex]`);
  }

  /** Focus moves on from comment `id`, which is leaving the list. */
  function moveOn(id: string) {
    focusTo.current = { selectors: around.current.get(id) ?? neighbours(id), orHeading: true, leaving: id };
  }

  function forget(id: string) {
    timers.current.get(id)?.forEach(clearTimeout);
    timers.current.delete(id);
    setLeaving((m) => {
      const next = new Map(m);
      next.delete(id);
      return next;
    });
  }

  /** Undo pressed: the line stays until the answer, and with any error. */
  function hold(id: string) {
    timers.current.get(id)?.forEach(clearTimeout);
    timers.current.delete(id);
    setLeaving((m) => new Map(m).set(id, "shown"));
  }

  function linger(id: string) {
    setLeaving((m) => new Map(m).set(id, "shown"));
    timers.current.set(id, [
      setTimeout(() => setLeaving((m) => (m.has(id) ? new Map(m).set(id, "fading") : m)), LINGER_MS - FADE_MS),
      setTimeout(() => {
        // Focus on its Undo would drop to the top of the page with the line.
        if (listRef.current?.querySelector(rowSelector(id))?.contains(document.activeElement)) moveOn(id);
        forget(id);
      }, LINGER_MS),
    ]);
  }

  function pick(next: CommentView) {
    focusTo.current = null;
    timers.current.forEach((ts) => ts.forEach(clearTimeout));
    timers.current.clear();
    setLeaving(new Map());
    setView(next);
  }

  /** `leaves`: resolving it takes it off this list (#927). */
  function item(versionId: string, c: CommentRow, versionTag?: string, leaves = false) {
    const current = versionId === currentId;
    const thread = replies.get(c.id) ?? [];
    const studioReplied = thread.some((r) => r.author_is_studio);
    const actions = commentActions(c, viewer, current, studioReplied);
    const mine = viewer.id !== null && c.author_user_id === viewer.id;
    return (
      <CommentItem
        key={c.id}
        c={c}
        active={c.id === activeId}
        actions={actions}
        avatars={avatars}
        thread={{
          replies: thread,
          replyActions: (r) => commentActions(r, viewer, current),
          trackId,
          versionId,
          commenterName,
          // "Author confirms" (RG, #266): the studio has answered the client's own comment.
          invite: !viewer.moderator && mine && studioReplied && actions.resolve,
        }}
        onSelect={() => onSelect(c)}
        loop={loopFor(c)}
        onStart={() => around.current.set(c.id, neighbours(c.id))}
        onDone={(change) => {
          if (change === "deleted") {
            onDeleted(c.id);
            moveOn(c.id);
          } else if (change === "resolved" && view === "open") {
            // It becomes the "Resolved … Undo" line.
            linger(c.id);
            focusTo.current = {
              selectors: [`${rowSelector(c.id)}[data-testid="resolved-undo"] button`],
              orHeading: false,
            };
          } else if (change === "resolved" && (!showResolved || leaves)) {
            moveOn(c.id);
          } // Otherwise it's still listed: the comment takes focus back to its Reopen or Resolve itself.
          around.current.delete(c.id);
        }}
        versionTag={versionTag}
      />
    );
  }

  // Show resolved applies to the list on screen; Open never shows resolved comments.
  const pool = view === "version" ? here : everything;
  const hasResolved = view !== "open" && pool.some((c) => c.resolved_at !== null);
  const hiddenCount = view === "open" || showResolved ? 0 : pool.filter((c) => c.resolved_at !== null).length;

  const exported = viewer.moderator ? exportGroups(byVersion, versions, view, playerVersionId, showResolved) : [];

  let body: React.ReactNode;
  if (everything.length === 0) {
    body = <p className="text-sm text-subtle">No comments yet.</p>;
  } else if (view === "version") {
    const shown = showResolved ? here : here.filter((c) => c.resolved_at === null);
    const answered = commentGroups(byVersion, versions, false)
      .filter((g) => g.version.id !== playerVersionId)
      .map((g) => ({ ...g, comments: g.comments.filter((c) => newMix?.answered.includes(c.id)) }))
      .filter((g) => g.comments.length > 0);
    const none = `No comments on v${player?.version_number} yet.`;
    const elsewhere = here.length === 0 && answered.length === 0 ? elsewhereNote(byVersion, versions, playerVersionId) : null;
    body = (
      <>
        {answered.length > 0 && (
          <div className={cx("-mx-4 flex flex-col", shown.length > 0 && "-mb-3")} data-testid="answered">
            {answered.map(({ version, comments }) => (
              <div key={version.id} className="flex flex-col">
                <GroupHeading>
                  v{version.version_number} · {newMix?.reviewed ? "Answered since your review" : "Answered"}
                </GroupHeading>
                <ol className="flex flex-col">{comments.map((c) => item(version.id, c, undefined, true))}</ol>
              </div>
            ))}
            {shown.length > 0 && <GroupHeading>v{player?.version_number}</GroupHeading>}
          </div>
        )}
        {here.length === 0 && answered.length > 0 && <Footnote>{none}</Footnote>}
        {here.length === 0 && answered.length === 0 && (
          <p className="text-sm text-subtle">
            {none}
            {elsewhere && (
              <>
                {" "}
                <Button variant="link" size="sm" onClick={() => pick("all")}>
                  {elsewhere}
                </Button>
              </>
            )}
          </p>
        )}
        {viewer.moderator && openThreadCount(here) >= 2 && (
          <ResolveAll key={playerVersionId} versionId={playerVersionId} open={openThreadCount(here)} versionNumber={player?.version_number} />
        )}
        {shown.length > 0 && (
          <ol className="-mx-4 flex flex-col">{shown.map((c) => item(playerVersionId, c))}</ol>
        )}
      </>
    );
  } else if (view === "all") {
    const groups = commentGroups(byVersion, versions, showResolved);
    body = (
      <>
        <div className="-mx-4 flex flex-col">
        {groups.map(({ version, comments }) => (
          <div key={version.id} className="group/vg flex flex-col" data-testid="version-group">
            <h3 className="group-first/vg:border-t-0 flex items-center justify-between gap-3 border-y border-line bg-surface-sunken px-4 py-2 font-mono text-[11px] leading-4 font-normal tracking-[.06em] text-subtle">
              <span className="flex min-w-0">
                <span className="shrink-0">v{version.version_number}</span>
                {/* Upper case after the number (mockup 102-a-all): "v3 · VOCAL UP · CURRENT". */}
                {version.name && <span className="truncate uppercase">{SEP}{version.name}</span>}
                {version.id === currentId && <span className="shrink-0 uppercase">{SEP}Current</span>}
                {version.id === playerVersionId && (
                  <span className="shrink-0 uppercase">
                    {SEP}
                    <span className="max-sm:hidden">In the player</span>
                    <span className="sm:hidden">Playing</span>
                  </span>
                )}
              </span>
              <span className="shrink-0">
                {comments.length}
                <span className="sr-only"> {comments.length === 1 ? "comment" : "comments"}</span>
              </span>
            </h3>
            <ol className="flex flex-col">{comments.map((c) => item(version.id, c))}</ol>
          </div>
        ))}
        </div>
        {versions.length === 1 && hiddenCount === 0 && <Footnote>Only one version so far.</Footnote>}
      </>
    );
  } else {
    const rows = openComments(byVersion, versions, new Set(leaving.keys()));
    body =
      rows.length === 0 ? (
        <p className="text-sm text-subtle">No open comments on any version. Everything has been resolved.</p>
      ) : (
        <>
          <ol className="-mx-4 flex flex-col">
            {rows.map(({ version, comment: c }) => {
              const state = leaving.get(c.id);
              return state && c.resolved_at !== null ? (
                <Resolved
                  key={c.id}
                  c={c}
                  versionTag={`v${version.version_number}`}
                  fading={state === "fading"}
                  onHold={() => hold(c.id)}
                  onUndone={() => {
                    forget(c.id);
                    focusTo.current = {
                      selectors: [`${rowSelector(c.id)} [data-focus="toggle"]`],
                      orHeading: false,
                    };
                  }}
                />
              ) : (
                item(version.id, c, `v${version.version_number}`)
              );
            })}
          </ol>
          <Footnote>Resolving a comment takes it off this list.</Footnote>
        </>
      );
  }

  return (
    <Card aria-label="Comments" id="comments" className={cx("scroll-mt-4", className)}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex grow items-center justify-between gap-3">
          <h2 ref={headingRef} tabIndex={-1} className="text-heading font-semibold">
            Comments
          </h2>
          {exported.length > 0 && (
            <ExportComments title={trackTitle} groups={exported} replies={replies} tagVersion={view !== "version"} />
          )}
        </div>
        {switchable && (
          // Show resolved goes with the views, after them, at both widths (#700, S15). The pane is too narrow for both on
          // one line, so it wraps to the right under them, above the list.
          <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2 max-sm:w-full">
            <ViewSwitch view={view} counts={counts} onPick={pick} />
            {hasResolved && (
              <Switch checked={showResolved} onCheckedChange={onShowResolved} data-testid="show-resolved">
                Show resolved
              </Switch>
            )}
          </div>
        )}
      </div>
      <div ref={listRef} className="flex flex-col gap-3">
        {body}
      </div>
      {hiddenCount > 0 && (
        <Footnote>
          {hiddenCount} resolved {hiddenCount === 1 ? "comment" : "comments"} hidden ·{" "}
          <Button variant="link" size="sm" onClick={() => onShowResolved(true)}>
            Show
          </Button>
        </Footnote>
      )}
    </Card>
  );
}

function rowSelector(id: string) {
  return `[data-comment-id="${id}"]`;
}

/** The band above comments of a version other than the player's in This version (#927), as All versions' groups have. */
function GroupHeading({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="border-y border-line bg-surface-sunken px-4 py-2 font-mono text-[11px] leading-4 font-normal tracking-[.06em] text-subtle uppercase">
      {children}
    </h3>
  );
}

/** A line under the list, across the card, above a rule. */
function Footnote({ children }: { children: React.ReactNode }) {
  return <p className="-mx-4 border-t border-line px-4 pt-2.5 text-sm text-subtle">{children}</p>;
}

const VIEWS: [CommentView, string][] = [
  ["version", "This version"],
  ["all", "All versions"],
  ["open", "Open"],
];

/** This version / All versions / Open, each with its count. Its own full-width row on a phone (mockup 102-phone). */
function ViewSwitch({
  view,
  counts,
  onPick,
}: {
  view: CommentView;
  counts: Record<CommentView, number>;
  onPick: (v: CommentView) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Show comments"
      data-testid="comment-views"
      className="inline-flex gap-0.5 rounded-control bg-surface-sunken p-0.5 ring-1 ring-line-strong ring-inset max-sm:grid max-sm:w-full max-sm:grid-cols-3"
    >
      {VIEWS.map(([v, label]) => (
        <button
          key={v}
          type="button"
          aria-pressed={view === v}
          onClick={() => onPick(v)}
          className={cx(
            // 32 px tall on a phone (#105), a finger's target.
            "cursor-pointer whitespace-nowrap rounded-[4px] px-2.5 py-1 text-xs font-medium leading-4 max-sm:py-2",
            view === v ? "bg-surface-raised text-foreground ring-1 ring-line-active ring-inset" : "text-muted hover:text-foreground",
          )}
        >
          {label}{" "}
          <span className="ml-1 font-mono font-normal text-subtle">{counts[v]}</span>
        </button>
      ))}
    </div>
  );
}

/** A comment just resolved from Open (mockup 102-a-open): what it was, and Undo, until it fades out. */
function Resolved({
  c,
  versionTag,
  fading,
  onHold,
  onUndone,
}: {
  c: CommentRow;
  versionTag: string;
  fading: boolean;
  onHold: () => void;
  onUndone: () => void;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function undo() {
    onHold();
    start(async () => {
      setError(null);
      try {
        const r = await changeComment({ commentId: c.id, action: "reopen" });
        if (r.ok) onUndone();
        else setError(r.error);
      } catch {
        setError("Couldn't reach the server. Try again.");
      }
    });
  }

  return (
    <li
      data-comment-id={c.id}
      data-testid="resolved-undo"
      className={cx(
        "flex flex-col gap-1 px-4 py-3 transition-opacity duration-500 [&+&]:border-t [&+&]:border-line",
        fading && "opacity-0",
      )}
    >
      <div className="flex items-baseline gap-2 text-sm text-subtle">
        <p className="min-w-0 truncate" role="status">
          Resolved <span className="font-mono text-xs">{versionTag}</span>
          {c.at_ms !== null && <span className="font-mono text-xs"> {formatCommentTime(c.at_ms, c.end_ms)}</span>} {c.author_name}: {c.body}
        </p>
        <Button variant="link" size="sm" onClick={undo} busy={pending} className="shrink-0">
          Undo
        </Button>
      </div>
      {error && <ErrorText>{error}</ErrorText>}
    </li>
  );
}

/**
 * Resolve all (#266 Q2): the studio resolves every open comment on the version in the player, after a yes in the row
 * (no dialog, like Delete). Each comment can be reopened on its own afterwards.
 */
function ResolveAll({ versionId, open, versionNumber }: { versionId: string; open: number; versionNumber?: number }) {
  const [asking, setAsking] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const askRef = useRef<HTMLButtonElement>(null);
  const yesRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (asking) yesRef.current?.focus();
  }, [asking]);

  function cancel() {
    setAsking(false);
    setError(null);
    requestAnimationFrame(() => askRef.current && focusIfLost(askRef.current));
  }

  function resolveAll() {
    start(async () => {
      setError(null);
      try {
        const r = await resolveAllComments({ versionId });
        if (!r.ok) setError(r.error);
        else setAsking(false);
      } catch {
        setError("Couldn't reach the server. Try again.");
      }
    });
  }

  return (
    <div className="flex flex-col gap-1.5" data-testid="resolve-all">
      {asking ? (
        <div
          className="flex flex-wrap items-center gap-3 rounded-control bg-surface-sunken px-3 py-2.5 ring-1 ring-line ring-inset"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              cancel();
            }
          }}
        >
          <p className="min-w-44 flex-1 text-sm">
            Resolve all {open} open comments on v{versionNumber}? You can reopen each one afterwards.
          </p>
          <Button ref={yesRef} onClick={resolveAll} busy={pending}>
            {pending ? "Resolving…" : "Resolve all"}
          </Button>
          <Button variant="link" size="sm" onClick={cancel} disabled={pending}>
            Cancel
          </Button>
        </div>
      ) : (
        <div className="flex justify-end">
          <Button ref={askRef} variant="subtle-link" size="sm" onClick={() => setAsking(true)}>
            Resolve all {open}
          </Button>
        </div>
      )}
      {error && <ErrorText>{error}</ErrorText>}
    </div>
  );
}
