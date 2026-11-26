"use client";

import Link from "next/link";
import { Fragment, use, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { Alert, Button, ErrorText, Input, Tag, cx } from "@/components/ui";
import { formatDuration } from "@/lib/waveform-rules";
import { trackNumber } from "@/lib/project-rules";
import {
  approveAll,
  canApproveAll,
  draftKey,
  insertTime,
  missingTrackNotes,
  endSentence,
  hasDraft,
  nameList,
  NAME_MAX,
  NOTE_MAX,
  readDraft,
  reviewCounts,
  reviewNoteError,
  reviewSummary,
  trackStatus,
  TRACK_NOTE_MAX,
  type Draft,
  type ReviewStatusRow,
  type TrackStatus,
  type Verdict,
} from "@/lib/review-rules";
import type { ReviewResult } from "@/lib/reviews";
import { StatusCell } from "@/components/review-status";
import { PlayheadContext } from "@/components/mix-review";
import { formatTimecode } from "@/lib/comment-rules";

export type ReviewTrack = {
  id: string;
  title: string;
  durationMs: number | null;
  /** The version a verdict applies to: always the current one (ADR 0020), whatever version is playing. */
  currentVersionId: string | null;
  currentVersionNumber: number | null;
};

// --- The draft lives in localStorage (per project), so a reload or moving between tracks loses nothing. ------------
const listeners = new Set<() => void>();
const memory = new Map<string, string | null>();
function readRaw(key: string): string | null {
  if (memory.has(key)) return memory.get(key) ?? null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeRaw(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    memory.delete(key);
  } catch {
    // Storage blocked: keep it for this page view.
    memory.set(key, value);
  }
  listeners.forEach((l) => l());
}
function subscribe(l: () => void) {
  listeners.add(l);
  window.addEventListener("storage", l);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", l);
  };
}

// Three amber bars where the open track's number would be.
function Playing() {
  return (
    <span aria-hidden="true" className="inline-flex h-3 items-end gap-0.5">
      {[7, 12, 4].map((h, i) => (
        <i key={i} className="block w-[3px] rounded-[1px] bg-primary" style={{ height: h }} />
      ))}
    </span>
  );
}

function Check() {
  return (
    <svg aria-hidden="true" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  );
}

/** Approve / Request changes for one track; pressing the picked one again clears it. */
function VerdictToggle({ title, value, onChange }: { title: string; value: Verdict | undefined; onChange: (v: Verdict | undefined) => void }) {
  const opt = (v: Verdict, label: string, on: string) => (
    <button
      type="button"
      aria-pressed={value === v}
      onClick={() => onChange(value === v ? undefined : v)}
      className={cx(
        "inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-[4px] px-2.5 py-[3px] text-xs font-medium leading-4",
        value === v ? cx(on, "ring-1 ring-inset") : "text-subtle hover:text-foreground",
      )}
    >
      {v === "approve" && value === v && <Check />}
      {label}
    </button>
  );
  return (
    <span role="group" aria-label={`Your review of ${title}`} className="inline-flex gap-0.5 rounded-control bg-surface-sunken p-0.5 ring-1 ring-line-strong ring-inset">
      {opt("approve", "Approve", "bg-success-surface text-success ring-success-line")}
      {opt("request_changes", "Request changes", "bg-danger-surface text-danger-strong ring-danger-line")}
    </span>
  );
}

/**
 * What should change on a track marked Request changes (option Y, 2026-11-26). Required for that track. On the track
 * that's playing, "Add 1:21" puts the playhead time into the note at the cursor.
 */
function TrackNote({
  id,
  title,
  value,
  onChange,
  canAddTime,
  missing,
}: {
  id: string;
  title: string;
  value: string;
  onChange: (note: string) => void;
  canAddTime: boolean;
  missing: boolean;
}) {
  const playhead = use(PlayheadContext);
  const ref = useRef<HTMLTextAreaElement>(null);
  // Where the reviewer last left the cursor in this note (the button takes focus); at the end until they place it.
  const caret = useRef<number | null>(null);
  const errId = useId();
  // The label shows the time as of the last render; the click reads the playhead fresh.
  function addTime() {
    const el = ref.current;
    if (!el || !playhead) return;
    const at = Math.min(caret.current ?? value.length, value.length);
    const next = insertTime(value, at, formatTimecode(playhead.now()));
    onChange(next.note.slice(0, TRACK_NOTE_MAX));
    caret.current = next.cursor;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(next.cursor, next.cursor);
    });
  }
  return (
    <div className="flex flex-col gap-1.5">
      <textarea
        ref={ref}
        id={id}
        rows={2}
        maxLength={TRACK_NOTE_MAX}
        value={value}
        aria-label={`What should change on ${title}?`}
        placeholder={`What should change on ${title}?`}
        aria-invalid={missing ? true : undefined}
        aria-describedby={missing ? errId : undefined}
        onChange={(e) => {
          caret.current = e.target.selectionStart;
          onChange(e.target.value);
        }}
        onSelect={(e) => {
          caret.current = e.currentTarget.selectionStart;
        }}
        className={cx(
          "min-h-11 w-full rounded-control border bg-surface px-2.5 py-2 text-sm text-foreground placeholder:text-faint hover:border-line-active focus-visible:border-focus-ring focus-visible:outline-offset-0",
          missing ? "border-danger" : "border-line-strong",
        )}
      />
      {canAddTime && playhead && (
        <span className="flex flex-wrap items-center gap-x-3 text-xs text-subtle">
          <button
            type="button"
            onClick={addTime}
            className="cursor-pointer text-accent-text underline decoration-accent-line underline-offset-4"
          >
            Add the playhead time
          </button>
          puts the time you&apos;re listening at into your note
        </span>
      )}
      {missing && (
        <span id={errId}>
          <ErrorText>Say what should change on {title}.</ErrorText>
        </span>
      )}
    </div>
  );
}

/** In place of the toggle on a track whose current mix the reviewer already approved. */
function YouApproved() {
  return <span className="text-xs text-success">You approved this mix</span>;
}

/** The line under a track's title while reviewing: what others have said about its current version. */
function statusLine(s: TrackStatus): { text: string; tone: "success" | "danger" | "subtle" } | null {
  if (s.kind === "approved") {
    const parts = [`Approved by ${s.by}`];
    if (s.also.length) parts.push(`also ${nameList(s.also)}`);
    if (s.requestedBy.length) parts.push(`changes requested by ${nameList(s.requestedBy)}`);
    return { text: parts.join(" · "), tone: "success" };
  }
  if (s.kind === "changes") return { text: `Changes requested by ${nameList(s.requestedBy)}`, tone: "danger" };
  if (s.kind === "review" && s.approvedVersion !== null) {
    return { text: `Approved v${s.approvedVersion} · v${s.currentVersion} in review`, tone: "subtle" };
  }
  return null;
}

/**
 * The client's track sheet with their review (#93, mockup A; the sheet is #20's). Each track with a mix gets an
 * Approve / Request changes toggle; "Approve all" sets every track to Approve, with Undo. A track marked Request changes
 * opens its track note under the row (option Y). The review card below holds the optional overall note and Submit
 * review. Nothing is sent until the reviewer confirms; then the sheet shows each track's status. A one-track project
 * shows no sheet: the toggle sits in the review card.
 */
export function ReviewSheet({
  projectId,
  tracks,
  open,
  initialStatus,
  initialName,
  canReview,
}: {
  /** False for a studio member previewing the client view: they see status, and review only through #178. */
  canReview: boolean;
  projectId: string;
  tracks: ReviewTrack[];
  open: number;
  initialStatus: ReviewStatusRow[];
  initialName: string;
}) {
  const single = tracks.length === 1;
  const key = draftKey(projectId);
  const raw = useSyncExternalStore(subscribe, () => readRaw(key), () => null);
  const current = useMemo(() => Object.fromEntries(tracks.map((t) => [t.id, t.currentVersionId])), [tracks]);
  const draft = useMemo(() => readDraft(raw, current), [raw, current]);
  const [rows, setRows] = useState(initialStatus);
  const status = useMemo(() => new Map(rows.map((r) => [r.song_id, r])), [rows]);
  // Tracks whose current mix this reviewer already approved: nothing more to say there but Withdraw, so they get no
  // toggle and Approve all skips them (submit_review would refuse a repeat-only review).
  const mine = useMemo(() => new Set(rows.filter((r) => r.my_approval_id).map((r) => r.song_id)), [rows]);
  const reviewable = tracks.filter((t) => t.currentVersionId && !mine.has(t.id)).map((t) => t.id);
  const picks = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(draft.picks)
          .filter(([id]) => !mine.has(id))
          .map(([id, p]) => [id, p.verdict]),
      ) as Record<string, Verdict | undefined>,
    [draft, mine],
  );
  const save = (next: Draft) => writeRaw(key, hasDraft(next) ? JSON.stringify(next) : null);
  // Track notes stay with the pick even when it flips to Approve, so Undo (or flipping back) brings them back.
  const setPicks = (next: Record<string, Verdict | undefined>) => {
    const out: Draft["picks"] = {};
    for (const t of tracks) {
      const v = next[t.id];
      const note = draft.picks[t.id]?.note;
      if (v && t.currentVersionId && !mine.has(t.id)) out[t.id] = { versionId: t.currentVersionId, verdict: v, ...(note ? { note } : {}) };
    }
    save({ picks: out, note: draft.note });
  };
  const trackNote = (id: string) => draft.picks[id]?.note ?? "";
  const setTrackNote = (id: string, note: string) => {
    const p = draft.picks[id];
    if (!p) return;
    setMissing((m) => (m.has(id) ? new Set([...m].filter((x) => x !== id)) : m));
    save({ picks: { ...draft.picks, [id]: { ...p, note } }, note: draft.note });
  };
  // Undo for Approve all: the picks it replaced, until the reviewer changes a track themselves.
  const [undo, setUndo] = useState<Draft["picks"] | null>(null);
  const pick = (id: string, v: Verdict | undefined) => {
    setUndo(null);
    setPicks({ ...picks, [id]: v });
  };
  // Tracks marked Request changes whose note was empty on Submit.
  const [missing, setMissing] = useState<Set<string>>(new Set());

  const [sent, setSent] = useState<string | null>(null); // the name it went out under, once submitted
  const [error, setError] = useState<string | null>(null);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [name, setName] = useState(initialName);
  const [pending, startTransition] = useTransition();
  // The dialog's form is rendered only while it's open, so its "Your name" never clashes with the composer's.
  const [confirming, setConfirming] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const ids = { note: useId(), noteHint: useId(), title: useId(), name: useId(), trackNote: useId() };
  const noteId = (songId: string) => `${ids.trackNote}-${songId}`;

  const counts = reviewCounts(reviewable, picks);
  const chosen = tracks.filter((t) => picks[t.id]);
  const dirty = hasDraft(draft);

  // Leaving the project with an unsent review: the browser's own prompt. Moving between tracks is a client-side
  // navigation, which never fires this, and the draft survives it anyway.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function submit() {
    setError(null);
    const gaps = missingTrackNotes(chosen.map((t) => ({ songId: t.id, verdict: picks[t.id]!, note: trackNote(t.id) })));
    setMissing(new Set(gaps));
    if (gaps.length) {
      document.getElementById(noteId(gaps[0]))?.focus();
      return;
    }
    const problem = reviewNoteError(chosen, draft.note);
    setNoteError(problem);
    if (problem) {
      noteRef.current?.focus();
      return;
    }
    setConfirming(true);
    dialogRef.current?.showModal();
  }

  function confirm() {
    if (!name.trim()) return;
    startTransition(async () => {
      try {
        const res = await fetch(`/api/projects/${projectId}/review`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            verdicts: chosen.map((t) => ({
              songId: t.id,
              versionId: draft.picks[t.id].versionId,
              verdict: picks[t.id],
              ...(picks[t.id] === "request_changes" ? { note: trackNote(t.id).trim() } : {}),
            })),
            note: draft.note,
            name: name.trim(),
          }),
        });
        const body = (await res.json()) as ReviewResult;
        dialogRef.current?.close();
        if (body.ok) {
          setRows(body.status);
          setSent(name.trim());
          setUndo(null);
          writeRaw(key, null);
          return;
        }
        setError(body.error);
        if (body.staleSongId) {
          setStale(true);
          const next = { ...picks };
          delete next[body.staleSongId];
          setPicks(next);
        }
      } catch {
        dialogRef.current?.close();
        setError("Couldn't reach the server. Try again.");
      }
    });
  }

  function withdraw(actionId: string) {
    startTransition(async () => {
      try {
        const res = await fetch(`/api/projects/${projectId}/review/withdraw`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ actionId }),
        });
        const body = (await res.json()) as ReviewResult;
        if (body.ok) setRows(body.status);
        else setError(body.error);
      } catch {
        setError("Couldn't reach the server. Try again.");
      }
    });
  }

  const reviewing = canReview && sent === null;
  const approveAllButton = (className?: string) =>
    undo ? (
      <span className={cx("inline-flex items-center gap-2.5 font-sans text-xs", className)}>
        <span className="text-success">All approved</span>
        <button
          type="button"
          onClick={() => {
            save({ picks: undo, note: draft.note });
            setUndo(null);
          }}
          className="cursor-pointer text-muted underline decoration-line-active underline-offset-4"
        >
          Undo
        </button>
      </span>
    ) : (
      <button
        type="button"
        onClick={() => {
          setUndo(draft.picks);
          setMissing(new Set());
          setPicks(approveAll(reviewable, picks));
        }}
        disabled={!canApproveAll(reviewable, picks)}
        className={cx(
          "cursor-pointer font-sans text-xs text-accent-text underline decoration-accent-line underline-offset-4 disabled:cursor-default disabled:opacity-50",
          className,
        )}
      >
        Approve all
      </button>
    );
  const withdrawLink = (row: ReviewStatusRow | undefined) =>
    row?.my_approval_id ? (
      <Button variant="danger-link" className="text-xs" disabled={pending} onClick={() => withdraw(row.my_approval_id!)}>
        Withdraw mine
      </Button>
    ) : null;

  const sheet = single ? null : (
    <div className="overflow-hidden rounded-card border border-line bg-surface">
      <table className="w-full table-fixed border-collapse text-left" aria-label="Tracks">
        <thead className="bg-surface-sunken font-mono text-xs text-faint">
          <tr className="border-b border-line">
            <th scope="col" className="w-14 px-4 py-2 font-normal">TRK</th>
            <th scope="col" className="px-4 py-2 font-normal">TITLE</th>
            <th scope="col" className="w-20 px-4 py-2 font-normal">LENGTH</th>
            <th scope="col" className="w-[300px] px-4 py-2 font-normal max-sm:hidden">
              <span className="flex items-center justify-between gap-2">
                {reviewing ? "YOUR REVIEW" : "STATUS"}
                {reviewing && reviewable.length > 0 && approveAllButton()}
              </span>
            </th>
          </tr>
        </thead>
        <tbody>
          {tracks.map((t, i) => {
            const isOpen = i === open;
            const playable = t.currentVersionId !== null;
            const row = status.get(t.id);
            const st = trackStatus(row);
            const line = statusLine(st);
            const verdict =
              playable &&
              (mine.has(t.id) ? (
                <YouApproved />
              ) : (
                <VerdictToggle title={t.title} value={picks[t.id]} onChange={(v) => pick(t.id, v)} />
              ));
            const statusCell = (
              <span className="flex flex-wrap items-center gap-1.5">
                <StatusCell status={st} />
                {withdrawLink(row)}
              </span>
            );
            const asking = reviewing && playable && picks[t.id] === "request_changes";
            return (
              <Fragment key={t.id}>
              <tr
                aria-current={isOpen ? "true" : undefined}
                aria-label={t.title}
                className={cx(
                  "border-t border-line align-middle first:border-t-0",
                  isOpen && "bg-accent-surface shadow-[inset_3px_0_0_var(--primary)]",
                )}
              >
                <td className="px-4 py-2.5 align-top font-mono text-sm text-subtle sm:align-middle">
                  {isOpen ? (
                    <>
                      <Playing />
                      <span className="sr-only">{trackNumber(i)}, playing</span>
                    </>
                  ) : (
                    trackNumber(i)
                  )}
                </td>
                <td className="min-w-0 px-4 py-2.5">
                  {isOpen ? (
                    <span className="block truncate font-medium">{t.title}</span>
                  ) : playable ? (
                    <Link
                      href={`/review/${projectId}?song=${t.id}`}
                      className="block truncate font-medium underline decoration-line-strong underline-offset-4 hover:decoration-line-active"
                    >
                      {t.title}
                    </Link>
                  ) : (
                    <span className="block truncate text-faint">{t.title}</span>
                  )}
                  {!playable && <span className="block text-xs text-faint">No mix yet</span>}
                  {reviewing && line && (
                    <span
                      className={cx(
                        "flex flex-wrap items-center gap-x-1.5 text-xs",
                        line.tone === "success" ? "text-success" : line.tone === "danger" ? "text-danger" : "text-subtle",
                      )}
                    >
                      {line.text}
                      {withdrawLink(row)}
                    </span>
                  )}
                  {playable && <div className="mt-1.5 flex flex-wrap items-center gap-1.5 sm:hidden">{reviewing ? verdict : statusCell}</div>}
                </td>
                <td className={cx("px-4 py-2.5 align-top font-mono text-sm sm:align-middle", t.durationMs === null ? "text-faint" : "text-subtle")}>
                  {t.durationMs === null ? "—" : formatDuration(t.durationMs)}
                </td>
                <td className="px-4 py-2.5 max-sm:hidden">
                  {!playable ? (reviewing && <span className="text-xs text-faint">Nothing to review</span>) : reviewing ? verdict : statusCell}
                </td>
              </tr>
              {asking && (
                <tr className={cx(isOpen && "bg-accent-surface shadow-[inset_3px_0_0_var(--primary)]")}>
                  <td />
                  <td colSpan={3} className="px-4 pb-3 max-sm:pl-0">
                    <TrackNote
                      id={noteId(t.id)}
                      title={t.title}
                      value={trackNote(t.id)}
                      onChange={(n) => setTrackNote(t.id, n)}
                      canAddTime={isOpen}
                      missing={missing.has(t.id)}
                    />
                  </td>
                </tr>
              )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      {reviewing && reviewable.length > 0 && (
        <div className="flex justify-end border-t border-line px-4 py-2.5 sm:hidden">{approveAllButton()}</div>
      )}
    </div>
  );

  const singleTrack = single ? tracks[0] : null;

  return (
    <>
      {sheet}
      {error && (
        <div className="flex flex-col gap-2">
          <Alert tone="danger">{error}</Alert>
          {stale && (
            <Button className="self-start" onClick={() => window.location.reload()}>
              Reload to hear the new mix
            </Button>
          )}
        </div>
      )}
      {!canReview ? (
        <p className="text-sm text-subtle">You&apos;re a member of this studio, so you see status here. Your client submits reviews on this page.</p>
      ) : reviewing ? (
        <section aria-label="Your review" className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <h2 className="text-heading font-semibold">Your review</h2>
            {!single && (
              <span className="flex flex-wrap gap-x-2.5 text-sm text-subtle" data-testid="review-counts">
                {counts.approve > 0 && <span className="font-medium text-success">{counts.approve} approve</span>}
                {counts.requestChanges > 0 && <span className="font-medium text-danger">{counts.requestChanges} request changes</span>}
                <span>{counts.none} not reviewed</span>
              </span>
            )}
          </div>
          {singleTrack?.currentVersionId && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-control bg-surface-sunken px-3 py-2.5">
              <span className="text-sm font-medium">
                This mix{" "}
                <span className="font-mono font-normal text-subtle">v{singleTrack.currentVersionNumber}</span>
                {(() => {
                  const line = statusLine(trackStatus(status.get(singleTrack.id)));
                  return line && <span className={cx("block text-xs font-normal", line.tone === "success" ? "text-success" : line.tone === "danger" ? "text-danger" : "text-subtle")}>{line.text}</span>;
                })()}
              </span>
              {mine.has(singleTrack.id) ? (
                <span className="flex items-center gap-1.5">
                  <YouApproved />
                  {withdrawLink(status.get(singleTrack.id))}
                </span>
              ) : (
                <VerdictToggle title={singleTrack.title} value={picks[singleTrack.id]} onChange={(v) => pick(singleTrack.id, v)} />
              )}
            </div>
          )}
          {singleTrack?.currentVersionId && picks[singleTrack.id] === "request_changes" && (
            <TrackNote
              id={noteId(singleTrack.id)}
              title={singleTrack.title}
              value={trackNote(singleTrack.id)}
              onChange={(n) => setTrackNote(singleTrack.id, n)}
              canAddTime
              missing={missing.has(singleTrack.id)}
            />
          )}
          <div className="flex flex-col gap-1">
            <label htmlFor={ids.note} className="text-sm font-medium">
              Note to the studio <span className="font-normal text-subtle">(optional)</span>
            </label>
            <textarea
              ref={noteRef}
              id={ids.note}
              rows={3}
              maxLength={NOTE_MAX}
              value={draft.note}
              placeholder="Anything about the project as a whole?"
              aria-invalid={noteError ? true : undefined}
              onChange={(e) => {
                setNoteError(null);
                save({ picks: draft.picks, note: e.target.value });
              }}
              className={cx(
                "min-h-16 rounded-control border bg-surface px-3 py-2.5 text-foreground placeholder:text-faint hover:border-line-active focus-visible:border-focus-ring focus-visible:outline-offset-0",
                noteError ? "border-danger" : "border-line-strong",
              )}
            />
            {noteError && <ErrorText>{noteError}</ErrorText>}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span id={ids.noteHint} className="text-xs text-subtle">
              Nothing is sent until you submit. Your picks are saved in this browser.
            </span>
            <Button variant="primary" onClick={submit} disabled={pending || !dirty}>
              Submit review
            </Button>
          </div>
        </section>
      ) : (
        <>
          <Alert tone="success">Review sent to the studio. {endSentence(`Thanks, ${sent}`)}</Alert>
          {single && (
            <div className="flex flex-wrap items-center gap-1.5" aria-label="Status">
              <StatusCell status={trackStatus(status.get(tracks[0].id))} />
              {withdrawLink(status.get(tracks[0].id))}
            </div>
          )}
          <section aria-label="Another review" className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface p-4">
            <div className="flex flex-col gap-0.5">
              <h2 className="font-semibold">Want to add something?</h2>
              <p className="text-sm text-subtle">You can send another review any time. A new mix of a track puts it back in review.</p>
            </div>
            <Button onClick={() => setSent(null)}>Start another review</Button>
          </section>
        </>
      )}

      <dialog
        ref={dialogRef}
        aria-labelledby={ids.title}
        onCancel={(e) => {
          if (pending) e.preventDefault();
        }}
        onClose={() => setConfirming(false)}
        className="m-auto w-[480px] max-w-[calc(100%-2rem)] rounded-card border border-line-strong bg-surface-raised p-5 text-foreground shadow-popover backdrop:bg-scrim max-sm:mb-0 max-sm:w-full max-sm:max-w-full max-sm:rounded-b-none"
      >
        {confirming && (
        <form
          className="flex flex-col gap-3.5"
          onSubmit={(e) => {
            e.preventDefault();
            confirm();
          }}
        >
          <h2 id={ids.title} className="text-heading font-semibold">
            Submit your review?
          </h2>
          <p className="text-sm text-muted">
            {reviewSummary(counts)}
            {counts.none > 0 && counts.none < reviewable.length && !single && ` ${nameList(tracks.filter((t) => reviewable.includes(t.id) && !picks[t.id]).map((t) => t.title))} ${counts.none === 1 ? "isn't" : "aren't"} reviewed.`}
          </p>
          {chosen.length > 0 && (
            <ul className="flex flex-col rounded-control border border-line text-sm" aria-label="Verdicts">
              {chosen.map((t) => {
                const st = trackStatus(status.get(t.id));
                const n = tracks.indexOf(t);
                return (
                  <li key={t.id} className="grid grid-cols-[28px_1fr_auto] items-center gap-2.5 border-t border-line px-3 py-2 first:border-t-0">
                    <span className="font-mono text-subtle">{trackNumber(n)}</span>
                    <span>
                      <span className="font-medium">{t.title}</span>{" "}
                      <span className="font-mono text-xs text-subtle">v{t.currentVersionNumber}</span>
                      {picks[t.id] === "approve" && st.kind === "approved" && (
                        <span className="block text-xs text-subtle">{endSentence(`Already approved by ${st.by}`)} Yours is recorded as also approved.</span>
                      )}
                    </span>
                    {picks[t.id] === "approve" ? <Tag tone="success">Approve</Tag> : <Tag tone="danger">Request changes</Tag>}
                    {picks[t.id] === "request_changes" && (
                      <span className="col-start-2 col-end-4 line-clamp-3 text-xs text-muted">{trackNote(t.id).trim()}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {draft.note.trim() && (
            <p className="line-clamp-3 border-l-2 border-line-strong pl-2.5 text-sm text-muted">&ldquo;{draft.note.trim()}&rdquo;</p>
          )}
          <div className="flex flex-col gap-1">
            <label htmlFor={ids.name} className="text-sm font-medium">
              Your name
            </label>
            <Input id={ids.name} value={name} maxLength={NAME_MAX} required onChange={(e) => setName(e.target.value)} disabled={pending} />
            <span className="text-xs text-subtle">The studio sees your name as you typed it; it isn&apos;t verified.</span>
          </div>
          <div className="flex items-center justify-between gap-3 max-sm:flex-col-reverse max-sm:items-stretch">
            <Button variant="link" onClick={() => dialogRef.current?.close()} disabled={pending}>
              Back
            </Button>
            <Button type="submit" variant="primary" disabled={pending || !name.trim()}>
              {pending ? "Sending…" : "Submit review"}
            </Button>
          </div>
        </form>
        )}
      </dialog>
    </>
  );
}
