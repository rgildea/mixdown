"use client";

import Link from "next/link";
import { Fragment, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { Alert, Button, ErrorText, Input, Tag, cx } from "@/components/ui";
import { formatDuration } from "@/lib/waveform-rules";
import { trackNumber } from "@/lib/project-rules";
import {
  approveAll,
  canApproveAll,
  commentsFromYou,
  draftKey,
  endSentence,
  hasDraft,
  myReviewLine,
  nameList,
  NAME_MAX,
  NOTE_MAX,
  readDraft,
  reasonMissing,
  requestsWithoutReason,
  reviewCounts,
  reviewNoteError,
  reviewSummary,
  trackStatus,
  withdrawnLine,
  type Draft,
  type ReviewStatusRow,
  type TrackStatus,
  type Verdict,
} from "@/lib/review-rules";
import { submitReview, withdrawApproval } from "@/app/review-actions";
import { StatusCell, WithdrawnLine } from "@/components/review-status";
import { VerdictToggle } from "@/components/verdict-toggle";
import { LocalDate } from "@/components/local-date";
import { carryPlayback, opensHere } from "@/components/transport";
import { VersionEmailCard, VersionEmailPrompt, type VersionEmailState } from "./version-emails";
import { FileDownload, type TrackFile } from "@/components/delivery-files";

export type ReviewTrack = {
  id: string;
  title: string;
  durationMs: number | null;
  /** The version a verdict applies to: always the current one (ADR 0020), whatever version is playing. */
  currentVersionId: string | null;
  currentVersionNumber: number | null;
  /** The track's released file (#603, mockup A): its Download in the FILE column; null before release or on none. */
  file?: TrackFile | null;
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

/**
 * Under a track marked Request changes (#292, mockups 1 and 2): how many comments the reviewer left on its current mix,
 * which say what should change; with none yet, where to say it (grey, red once Submit found it missing).
 */
function Reason({
  id,
  title,
  count,
  missing,
  commentsOff,
}: {
  id: string;
  title: string;
  count: number;
  missing: boolean;
  /** Comments off for the link (#230): the note is the only way left to say why. */
  commentsOff: boolean;
}) {
  return count > 0 ? (
    <p id={id} className="text-sm text-muted">
      <span className="font-medium text-foreground">{commentsFromYou(count)}</span> on this mix say what should change.
      {!commentsOff && " Add more on the waveform."}
    </p>
  ) : (
    // tabIndex -1: a refused Submit moves focus here, so keyboard and screen-reader users hear what's missing.
    <p id={id} tabIndex={-1} className={cx("text-sm outline-none", missing ? "text-danger" : "text-subtle")}>
      {reasonMissing(title, commentsOff)}
    </p>
  );
}

/** In place of the toggle on a track whose current mix the reviewer already approved. */
function YouApproved() {
  return <span className="text-xs text-success">You approved this mix</span>;
}

/** The line under a track's title while reviewing: what others have said about its current version. */
function statusLine(s: TrackStatus): { text: string; tone: "success" | "danger" | "subtle" } | null {
  if (s.kind === "approved") {
    const parts = [`Approved by ${s.by}${s.recordedBy ? `, recorded by ${s.recordedBy}` : ""}`];
    if (s.also.length) parts.push(`also ${nameList(s.also)}`);
    if (s.requestedBy.length) parts.push(`changes requested by ${nameList(s.requestedBy)}`);
    return { text: parts.join(" · "), tone: "success" };
  }
  if (s.kind === "changes") {
    const by = s.recordedBy ? `, recorded by ${s.recordedBy}` : "";
    return { text: `Changes requested by ${nameList(s.requestedBy)}${by}`, tone: "danger" };
  }
  if (s.kind === "review" && s.approvedVersion !== null) {
    return { text: `Approved v${s.approvedVersion} · v${s.currentVersion} in review`, tone: "subtle" };
  }
  return null;
}

/**
 * The client's track sheet with their review (#93, mockup A; the sheet is #20's). Each track with a mix gets an
 * Approve / Request changes toggle; "Approve all" sets every track to Approve, with Undo. Under a track marked Request
 * changes, a line counts the reviewer's comments on it, which say what should change (#292): Request changes needs at
 * least one (#637; the overall note counts only with comments off, #230). The review card below holds the optional overall note and Submit
 * review. Nothing is sent until the reviewer confirms; then the sheet shows each track's status. A one-track project
 * shows no sheet: the toggle sits in the review card.
 */
export function ReviewSheet({
  projectId,
  tracks,
  open,
  reviewStatus: rows,
  initialName,
  canReview,
  recordHref,
  myComments,
  commentsOff = false,
  versionEmail = null,
  projectTitle,
  studio,
  folded = false,
  checksumsOnRecord = false,
}: {
  /** Every released track is the approved file (#583): the line under the list points to the checksums (#603). */
  checksumsOnRecord?: boolean;
  /** Files released (or waiting on payment, #583): the review card folds to one line until the client opens it. */
  folded?: boolean;
  /** The client's new-version email (#262): null for a studio member, who gets no card. */
  versionEmail?: VersionEmailState | null;
  projectTitle: string;
  /** The studio's name (#80), or null: who the email cards say sees the address. */
  studio: string | null;
  /** Comments off for the link (#230): reasons point at the note only. */
  commentsOff?: boolean;
  /** The reviewer's own comments on each track's current version (#292), by track id; fresh after each comment (ADR 0022). */
  myComments: Record<string, number>;
  /** False for a studio member previewing the client view: they see status, and review only through #178. */
  canReview: boolean;
  /** The approval record (#235): linked under the sheet, and from each withdrawn line (to the track's block). */
  recordHref: string;
  projectId: string;
  tracks: ReviewTrack[];
  open: number;
  /** Each track's review status, fresh after every review or withdrawal (ADR 0022). */
  reviewStatus: ReviewStatusRow[];
  initialName: string;
}) {
  const single = tracks.length === 1;
  const key = draftKey(projectId);
  const raw = useSyncExternalStore(subscribe, () => readRaw(key), () => null);
  const current = useMemo(() => Object.fromEntries(tracks.map((t) => [t.id, t.currentVersionId])), [tracks]);
  const draft = useMemo(() => readDraft(raw, current), [raw, current]);
  const status = useMemo(() => new Map(rows.map((r) => [r.track_id, r])), [rows]);
  // Tracks whose current mix this reviewer already approved: nothing more to say there but Withdraw, so they get no
  // toggle and Approve all skips them (submit_review would refuse a repeat-only review).
  const mine = useMemo(() => new Set(rows.filter((r) => r.my_approval_id).map((r) => r.track_id)), [rows]);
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
  const setPicks = (next: Record<string, Verdict | undefined>) => {
    const out: Draft["picks"] = {};
    for (const t of tracks) {
      const v = next[t.id];
      if (v && t.currentVersionId && !mine.has(t.id)) out[t.id] = { versionId: t.currentVersionId, verdict: v };
    }
    save({ picks: out, note: draft.note });
  };
  // Undo for Approve all: the picks it replaced, until the reviewer changes a track themselves.
  const [undo, setUndo] = useState<Draft["picks"] | null>(null);
  const pick = (id: string, v: Verdict | undefined) => {
    setUndo(null);
    if (v !== "request_changes") forget([id]);
    setPicks({ ...picks, [id]: v });
  };
  // Tracks marked Request changes that had no reason on Submit; red until they get one (a comment; the note with comments off), or
  // stop being Request changes (Approve, Approve all, cleared). Switched back later, the hint starts grey again.
  const [missing, setMissing] = useState<Set<string>>(new Set());
  const forget = (ids: string[]) =>
    setMissing((m) => (ids.some((id) => m.has(id)) ? new Set([...m].filter((id) => !ids.includes(id))) : m));
  const unexplained = (id: string) =>
    missing.has(id) && picks[id] === "request_changes" && !(myComments[id] > 0) && !(commentsOff && draft.note.trim());

  const [sent, setSent] = useState<string | null>(null); // the name it went out under, once submitted
  const [error, setError] = useState<string | null>(null);
  // Set by Submit with nothing picked and no note; shown only while that still holds, so a pick or a note clears it.
  const [noteErrorShown, setNoteError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  // One name per reviewer, set once (#634): a name saved by a comment (it arrives as initialName after refresh()) is the
  // review's too, shown and not editable; the field is only for a reviewer who has never given one.
  const [typedName, setTypedName] = useState("");
  const name = initialName || typedName;
  const [nameError, setNameError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [pending, startTransition] = useTransition();
  // The dialog's form is rendered only while it's open, so its "Your name" never clashes with the composer's.
  const [confirming, setConfirming] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const ids = { note: useId(), noteHint: useId(), title: useId(), name: useId(), reason: useId() };
  const reasonId = (trackId: string) => `${ids.reason}-${trackId}`;

  const counts = reviewCounts(reviewable, picks);
  const chosen = tracks.filter((t) => picks[t.id]);
  // The note is the place to say why only with comments off (#230); otherwise it's a comment on the track (#637).
  const noteMissing = commentsOff && chosen.some((t) => unexplained(t.id));
  const noteError = noteErrorShown && reviewNoteError(chosen, draft.note, single);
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
    const gaps = requestsWithoutReason(
      chosen.map((t) => ({ trackId: t.id, verdict: picks[t.id]! })),
      myComments,
      draft.note,
      commentsOff,
    );
    setMissing(new Set(gaps));
    if (gaps.length) {
      // The red line under the track says what's missing: focus it (it scrolls into view and is read out). With comments
      // off the note is the fix, so focus that. Never the comment box: focusing it starts a draft pinned at the playhead, 0:00 before playing, which
      // stays open after the review is sent (#626).
      if (commentsOff) noteRef.current?.focus();
      else {
        const line = document.getElementById(reasonId(gaps[0]));
        line?.scrollIntoView({ block: "center" });
        line?.focus({ preventScroll: true });
      }
      return;
    }
    const problem = reviewNoteError(chosen, draft.note, single);
    setNoteError(problem);
    if (problem) {
      noteRef.current?.focus();
      return;
    }
    setConfirming(true);
    dialogRef.current?.showModal();
  }

  function confirm() {
    if (!name.trim()) {
      setNameError("Enter your name to send your review.");
      nameRef.current?.focus();
      return;
    }
    startTransition(async () => {
      try {
        const body = await submitReview(projectId, {
          verdicts: chosen.map((t) => ({
            trackId: t.id,
            versionId: draft.picks[t.id].versionId,
            verdict: picks[t.id],
          })),
          note: draft.note,
          name: name.trim(),
        });
        dialogRef.current?.close();
        if (body.ok) {
          setSent(name.trim());
          setUndo(null);
          writeRaw(key, null);
          return;
        }
        setError(body.error);
        if (body.unexplained?.length) setMissing(new Set(body.unexplained));
        if (body.staleTrackId) {
          setStale(true);
          const next = { ...picks };
          delete next[body.staleTrackId];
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
        const body = await withdrawApproval(actionId);
        if (!body.ok) setError(body.error);
      } catch {
        setError("Couldn't reach the server. Try again.");
      }
    });
  }

  const reviewing = canReview && sent === null;
  // B (#262): after sending, ask for an address once, while this client has none and the project has room.
  const askingEmail = sent !== null && !!versionEmail && !versionEmail.email && !versionEmail.atCap;
  // Folded after release (#583, flow review #541): reviewing stays possible, it just stops leading. A draft in progress
  // or "Change your review" opens the full card.
  const [opened, setOpened] = useState(false);
  const foldedLine = folded && !opened && !dirty ? myReviewLine(tracks, rows) : undefined;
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

  // The latest withdrawn approval of a track's current version (#235), from the live status rows.
  const withdrawnFor = (t: ReviewTrack, className?: string) => {
    const w = withdrawnLine(status.get(t.id), t.currentVersionId);
    return w ? <WithdrawnLine withdrawn={w} href={`${recordHref}#track-${t.id}`} className={className} /> : null;
  };

  // Released files (#603): each track downloads from its own row.
  const files = tracks.some((t) => t.file);
  const sheet = single ? null : (
    <div className="flex flex-col gap-2">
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
            {files && (
              <th scope="col" className="w-16 px-4 py-2 font-normal">
                FILE
              </th>
            )}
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
                    // Like the player's Next (#626): playback carries on into the track and the page stays where it is.
                    <Link
                      href={`/review/${projectId}?track=${t.id}`}
                      scroll={false}
                      onClick={(e) => {
                        if (opensHere(e)) carryPlayback();
                      }}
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
                  {withdrawnFor(t)}
                  {playable && <div className="mt-1.5 flex flex-wrap items-center gap-1.5 sm:hidden">{reviewing ? verdict : statusCell}</div>}
                </td>
                <td className={cx("px-4 py-2.5 align-top font-mono text-sm sm:align-middle", t.durationMs === null ? "text-faint" : "text-subtle")}>
                  {t.durationMs === null ? "—" : formatDuration(t.durationMs)}
                </td>
                <td className="px-4 py-2.5 max-sm:hidden">
                  {!playable ? (reviewing && <span className="text-xs text-faint">Nothing to review</span>) : reviewing ? verdict : statusCell}
                </td>
                {files && <td className="px-4 py-2.5 align-top sm:align-middle">{t.file && <FileDownload file={t.file} />}</td>}
              </tr>
              {asking && (
                <tr aria-label={`Why changes on ${t.title}`} className={cx(isOpen && "bg-accent-surface shadow-[inset_3px_0_0_var(--primary)]")}>
                  <td className="max-sm:hidden" />
                  <td colSpan={files ? 4 : 3} className="px-4 pb-3 max-sm:pl-4">
                    <Reason id={reasonId(t.id)} title={t.title} count={myComments[t.id] ?? 0} missing={unexplained(t.id)} commentsOff={commentsOff} />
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
    {files && (
      <p className="text-xs text-subtle">
        Download each track from its row
        {tracks.some((t) => t.file?.locked) ? (
          " once it's paid"
        ) : (
          // Phones have no Download all (ADR 0025).
          <span className="max-sm:hidden">, or all of them at once above</span>
        )}
        .
        {checksumsOnRecord && (
          <>
            {" "}
            Checksums are on the{" "}
            <Link href={recordHref} className="text-foreground underline decoration-line-active underline-offset-4 hover:decoration-foreground">
              approval record
            </Link>
            .
          </>
        )}
      </p>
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
      ) : reviewing && foldedLine !== undefined ? (
        <section aria-label="Your review" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-card border border-line bg-surface p-4">
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2 className="font-semibold">Your review</h2>
            <p className="text-sm text-subtle" data-testid="review-folded">
              {foldedLine ? (
                <>
                  {foldedLine.text}, <LocalDate iso={foldedLine.at} format="day" />.
                </>
              ) : (
                "You haven't sent a review of these mixes."
              )}
            </p>
          </div>
          <Button variant="link" onClick={() => setOpened(true)}>
            {foldedLine ? "Change your review" : "Review the mixes"}
          </Button>
        </section>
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
                {withdrawnFor(singleTrack, "font-normal")}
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
            <Reason
              id={reasonId(singleTrack.id)}
              title={singleTrack.title}
              count={myComments[singleTrack.id] ?? 0}
              missing={unexplained(singleTrack.id)}
              commentsOff={commentsOff}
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
              aria-invalid={noteError || noteMissing ? true : undefined}
              aria-describedby={noteMissing ? reasonId(chosen.find((t) => unexplained(t.id))!.id) : undefined}
              onChange={(e) => {
                setNoteError(null);
                save({ picks: draft.picks, note: e.target.value });
              }}
              className={cx(
                "min-h-16 rounded-control border bg-surface px-3 py-2.5 text-foreground placeholder:text-faint hover:border-line-active focus-visible:border-focus-ring focus-visible:outline-offset-0",
                noteError || noteMissing ? "border-danger" : "border-line-strong",
              )}
            />
            {noteError && <ErrorText>{noteError}</ErrorText>}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span id={ids.noteHint} className="text-xs text-subtle">
              Nothing is sent until you submit. Your picks are saved in this browser.
            </span>
            <Button variant="primary" onClick={submit} disabled={pending || (!dirty && reviewable.length === 0)}>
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
              {withdrawnFor(tracks[0], "basis-full")}
            </div>
          )}
          {/* B (#262): ask once a review is sent, only while this client has no address and the project has room. */}
          {askingEmail && (
            <VersionEmailPrompt projectId={projectId} projectTitle={projectTitle} studio={studio} />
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

      {/* A (#262): always under the review for a client, so one who only listens can opt in too. Hidden while B asks the
          same thing above it (#626). */}
      {versionEmail && canReview && !askingEmail && <VersionEmailCard projectId={projectId} studio={studio} state={versionEmail} />}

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
                      <span className="col-start-2 col-end-4 text-xs text-muted">
                        {(myComments[t.id] ?? 0) > 0 ? `${commentsFromYou(myComments[t.id])} say what should change.` : "Your note says what should change."}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {draft.note.trim() && (
            <p className="line-clamp-3 border-l-2 border-line-strong pl-2.5 text-sm text-muted">&ldquo;{draft.note.trim()}&rdquo;</p>
          )}
          {initialName ? (
            <p className="text-sm text-subtle">
              Sending as <span className="font-medium text-foreground">{initialName}</span>
            </p>
          ) : (
            <div className="flex flex-col gap-1">
              <label htmlFor={ids.name} className="text-sm font-medium">
                Your name (required)
              </label>
              <Input
                ref={nameRef}
                id={ids.name}
                value={typedName}
                maxLength={NAME_MAX}
                aria-invalid={nameError !== null}
                onChange={(e) => {
                  setTypedName(e.target.value);
                  setNameError(null);
                }}
                disabled={pending}
              />
              {nameError && <ErrorText>{nameError}</ErrorText>}
              <span className="text-xs text-subtle">The studio sees your name as you typed it; it isn&apos;t verified.</span>
            </div>
          )}
          <div className="flex items-center justify-between gap-3 max-sm:flex-col-reverse max-sm:items-stretch">
            <Button variant="link" onClick={() => dialogRef.current?.close()} disabled={pending}>
              Back
            </Button>
            <Button type="submit" variant="primary" disabled={pending}>
              {pending ? "Sending…" : "Submit review"}
            </Button>
          </div>
        </form>
        )}
      </dialog>
    </>
  );
}
