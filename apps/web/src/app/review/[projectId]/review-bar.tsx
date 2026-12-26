"use client";

import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, ButtonLink, Dialog, ErrorText, Input, Tag, cx, type DialogHandle } from "@/components/ui";
import { LocalDate } from "@/components/local-date";
import { trackNumber } from "@/lib/project-rules";
import {
  approveAll,
  canApproveAll,
  commentsFromYou,
  say,
  endSentence,
  NAME_MAX,
  nameList,
  NOTE_MAX,
  reasonMissing,
  requestsWithoutReason,
  reviewCounts,
  reviewNoteError,
  reviewSummary,
  trackStatus,
} from "@/lib/review-rules";
import { waitingHeading, waitingLine } from "@/lib/new-mix-rules";
import { submitReview } from "@/app/review-actions";
import { useReview } from "./review-context";

/**
 * The review bar along the bottom of the client's page, on every track (#624, mockup B2): "Your review · 1 approve ·
 * 1 request changes · 1 to go" and Submit review, with Approve all on an album. Once sent (B4, review C3): "Review sent",
 * when and as whom, and Change, the same after a reload. Submit opens the send dialog (B3), which holds the note and
 * names each track and version the client's name goes on. Back to a new mix (#927): "1 new mix to review", which track, and
 * the way to it while another one is open. Nothing for anyone who can't review here.
 */
export function ReviewBar() {
  const r = useReview();
  const router = useRouter();
  const dialogRef = useRef<DialogHandle>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const ids = { title: useId(), note: useId(), name: useId() };
  const [typedName, setTypedName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  if (r.mode === "status") return null;

  // One name per reviewer, set once (#634): a name saved by a comment is the review's too, shown and not editable.
  const name = r.initialName || typedName;
  const counts = reviewCounts(r.reviewable, r.picks, r.sentRequests);
  const chosen = r.tracks.filter((t) => r.picks[t.id]);
  const gaps = requestsWithoutReason(
    chosen.map((t) => ({ trackId: t.id, verdict: r.picks[t.id]! })),
    r.myComments,
  );
  const openTrack = r.open === -1 ? null : r.tracks[r.open];
  // The tracks with a mix that have no new one for this client: "you approved the other 3".
  const others = r.tracks.filter((t) => t.currentVersionId && !r.newMixes.some((m) => m.trackId === t.id));
  const onNewMix = r.newMixes.some((m) => m.trackId === openTrack?.id);

  function openDialog() {
    r.setError(null);
    setNoteError(null);
    setStale(false);
    r.setConfirming(true);
    dialogRef.current?.showModal();
  }
  const close = () => dialogRef.current?.close();

  /** Out of the dialog to where the reason goes: the comment box under the open track, or that track's page. */
  function goComment(trackId: string) {
    close();
    if (openTrack?.id === trackId) r.commentOnCurrent();
    else router.push(`/review/${r.projectId}?track=${trackId}`, { scroll: false });
  }

  function send() {
    r.setMissing(new Set(gaps));
    if (gaps.length) {
      document.getElementById(`gap-${gaps[0]}`)?.focus();
      return;
    }
    const problem = reviewNoteError(chosen, r.draft.note, r.single);
    setNoteError(problem);
    if (problem) {
      noteRef.current?.focus();
      return;
    }
    if (!name.trim()) {
      setNameError("Enter your name to send your review.");
      nameRef.current?.focus();
      return;
    }
    r.setError(null);
    r.startTransition(async () => {
      try {
        await r.savePlays();
        const body = await submitReview(r.projectId, {
          verdicts: chosen.map((t) => ({ trackId: t.id, versionId: r.draft.picks[t.id].versionId, verdict: r.picks[t.id] })),
          note: r.draft.note,
          name: name.trim(),
        });
        if (body.ok) {
          close();
          r.sent(name.trim());
          return;
        }
        r.setError(body.error);
        if (body.unexplained?.length) r.setMissing(new Set(body.unexplained));
        if (body.staleTrackId) {
          setStale(true);
          const next = { ...r.picks };
          delete next[body.staleTrackId];
          r.setPicks(next);
        }
      } catch {
        r.setError("Couldn't reach the server. Try again.");
      }
    });
  }

  const approveAllLink = !r.single && r.reviewable.length > 0 && (
    r.undo ? (
      <span className="inline-flex items-center gap-2.5 text-xs">
        <span className="text-success">All approved</span>
        <Button variant="subtle-link" className="text-xs" onClick={r.undoApproveAll}>
          Undo
        </Button>
      </span>
    ) : (
      <Button
        variant="link"
        className="text-xs"
        disabled={!canApproveAll(r.reviewable, r.picks)}
        onClick={() => r.approveAllPicks(approveAll(r.reviewable, r.picks))}
      >
        Approve all
      </Button>
    )
  );

  return (
    <>
      {/* The bar is fixed: this keeps it from ever covering the end of the page. */}
      <div aria-hidden="true" className="h-24 sm:h-20" />
      <section
        aria-label="Your review"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-line-strong bg-surface-raised pb-[env(safe-area-inset-bottom)]"
      >
        <div className="mx-auto flex w-full max-w-wide items-center justify-between gap-4 px-4 py-3 sm:px-6">
          {r.folded ? (
            <>
              <div className="flex min-w-0 flex-col gap-0.5">
                <h2 className="text-sm font-medium">Your review</h2>
                <p className="text-xs text-subtle" data-testid="review-folded">
                  You haven&apos;t sent a review of these mixes.
                </p>
              </div>
              <Button onClick={() => r.setChanging(true)}>Review the mixes</Button>
            </>
          ) : r.mode === "waiting" ? (
            <>
              <div className="flex min-w-0 flex-col gap-0.5">
                <h2 className="text-sm font-medium">{waitingHeading(r.newMixes.length)}</h2>
                <p className="break-words text-xs text-subtle" data-testid="review-waiting">
                  {waitingLine(r.newMixes, others.length, others.filter((t) => r.mine.has(t.id)).length)}
                </p>
              </div>
              {onNewMix ? (
                <Button variant="primary" onClick={openDialog}>
                  Submit review
                </Button>
              ) : (
                <ButtonLink href={`/review/${r.projectId}?track=${r.newMixes[0].trackId}`} variant="primary" className="max-w-1/2">
                  <span className="truncate">Go to {r.newMixes[0].title}</span>
                </ButtonLink>
              )}
            </>
          ) : r.mode === "sent" ? (
            <>
              <div className="flex min-w-0 flex-col gap-0.5">
                <h2 className="text-sm font-medium text-success">Review sent</h2>
                <p className="text-xs text-subtle" data-testid="review-sent">
                  <LocalDate iso={r.sentAt!} format="weekday" />
                  {name && ` · as ${name}`}
                  {` · ${r.studio ?? "The studio"} has it`}
                </p>
              </div>
              <Button onClick={() => r.setChanging(true)}>Change</Button>
            </>
          ) : (
            <>
              <div className="flex min-w-0 flex-col gap-0.5">
                <h2 className="text-sm font-medium">Your review</h2>
                <p className="flex flex-wrap items-center gap-x-2.5 text-xs text-subtle" data-testid="review-counts">
                  {!r.single && (
                    <>
                      {counts.approve > 0 && <span className="text-success">{counts.approve} approve</span>}
                      {counts.requestChanges > 0 && <span className="text-danger">{counts.requestChanges} request changes</span>}
                      <span>{counts.none} to go</span>
                    </>
                  )}
                  {r.single && <span>Nothing is sent until you submit.</span>}
                  {approveAllLink}
                </p>
              </div>
              <span className="flex shrink-0 items-center gap-3">
                {/* With a review sent, Cancel goes back to it and drops the draft (#774), even once something is picked. */}
                {r.sentAt && (!r.waiting || r.changing) && (
                  <Button variant="link" onClick={r.discard}>
                    Cancel
                  </Button>
                )}
                <Button variant="primary" onClick={openDialog} disabled={r.pending}>
                  Submit review
                </Button>
              </span>
            </>
          )}
        </div>
        {r.error && !r.confirming && (
          <div className="mx-auto w-full max-w-wide px-4 pb-3 sm:px-6">
            <Alert tone="danger">{r.error}</Alert>
          </div>
        )}
      </section>

      <Dialog
        ref={dialogRef}
        aria-labelledby={ids.title}
        busy={r.pending}
        onClose={() => r.setConfirming(false)}
        className="w-[480px]"
      >
        {r.confirming && (
          <form
            className="flex flex-col gap-3.5"
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
          >
            <h2 id={ids.title} className="text-heading font-semibold">
              Send your review?
            </h2>
            <p className="text-sm text-muted">
              {reviewSummary(counts)}
              {chosen.length > 0 &&
                counts.none > 0 &&
                !r.single &&
                ` ${nameList(r.tracks.filter((t) => r.reviewable.includes(t.id) && !r.picks[t.id] && !r.sentRequests.has(t.id)).map((t) => t.title))} ${counts.none === 1 ? "isn't" : "aren't"} reviewed.`}
            </p>
            {/* Exactly what the client's name goes on (RG's check, 2026-12-16): each track and its version. */}
            {chosen.length > 0 && (
              <ul className="flex flex-col rounded-control border border-line text-sm" aria-label="Verdicts">
                {chosen.map((t) => {
                  const st = trackStatus(r.status.get(t.id));
                  const gap = gaps.includes(t.id);
                  return (
                    <li key={t.id} className="flex flex-col gap-1 border-t border-line px-3 py-2 first:border-t-0">
                      <span className="flex items-center gap-2.5">
                        {!r.single && <span className="font-mono text-subtle">{trackNumber(r.tracks.indexOf(t))}</span>}
                        <span className="min-w-0 flex-1">
                          <span className="font-medium">{t.title}</span>{" "}
                          <span className="font-mono text-xs text-subtle">v{t.currentVersionNumber}</span>
                        </span>
                        {r.picks[t.id] === "approve" ? <Tag tone="success">Approve</Tag> : <Tag tone="danger">Request changes</Tag>}
                      </span>
                      {r.picks[t.id] === "approve" && st.kind === "approved" && (
                        <span className="text-xs text-subtle">{endSentence(`Already approved by ${st.by}`)} Yours is recorded as also approved.</span>
                      )}
                      {r.picks[t.id] === "request_changes" && !gap && (
                        <span className="text-xs text-muted">{commentsFromYou(r.myComments[t.id])} {say(r.myComments[t.id])} what should change.</span>
                      )}
                      {gap && (
                        // tabIndex -1: Send with no reason moves focus here, so keyboard and screen-reader users hear it.
                        <span id={`gap-${t.id}`} tabIndex={-1} className={cx("text-xs outline-none", r.missing.has(t.id) ? "text-danger" : "text-subtle")}>
                          {reasonMissing(t.title)}{" "}
                          <Button variant="link" className="text-xs" onClick={() => goComment(t.id)} disabled={r.pending}>
                            {openTrack?.id === t.id ? "Comment now" : `Go to ${t.title}`}
                          </Button>
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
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
                value={r.draft.note}
                placeholder="Anything about the project as a whole?"
                aria-invalid={noteError ? true : undefined}
                onChange={(e) => {
                  setNoteError(null);
                  r.setNote(e.target.value);
                }}
                className={cx(
                  "min-h-16 rounded-control border bg-surface px-3 py-2.5 text-foreground placeholder:text-subtle hover:border-subtle focus-visible:border-focus-ring focus-visible:outline-offset-0",
                  noteError ? "border-danger" : "border-line-active",
                )}
              />
              {noteError && <ErrorText>{noteError}</ErrorText>}
            </div>
            {r.initialName ? (
              <p className="text-sm text-subtle">
                Sending as <span className="font-medium text-foreground">{r.initialName}</span>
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
                  autoComplete="name"
                  aria-invalid={nameError !== null}
                  onChange={(e) => {
                    setTypedName(e.target.value);
                    setNameError(null);
                  }}
                  disabled={r.pending}
                />
                {nameError && <ErrorText>{nameError}</ErrorText>}
                <span className="text-xs text-subtle">The studio sees your name as you typed it; it isn&apos;t verified.</span>
              </div>
            )}
            {r.error && (
              <div className="flex flex-col gap-2">
                <Alert tone="danger">{r.error}</Alert>
                {stale && (
                  <Button className="self-start" onClick={() => window.location.reload()}>
                    Reload to hear the new mix
                  </Button>
                )}
              </div>
            )}
            <div className="flex items-center justify-between gap-3 max-sm:flex-col-reverse max-sm:items-stretch">
              <Button variant="link" onClick={close} disabled={r.pending}>
                Back
              </Button>
              <Button type="submit" variant="primary" busy={r.pending}>
                {r.pending ? "Sending…" : "Send review"}
              </Button>
            </div>
          </form>
        )}
      </Dialog>
    </>
  );
}
