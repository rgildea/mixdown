import "client-only";

import { forwardRef, useId, useImperativeHandle, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Button, ErrorText, Input, Tag, cx } from "@/components/ui";
import { focusHeading, openAtFirstControl } from "@/components/step-focus";
import { VerdictToggle } from "@/components/verdict-toggle";
import {
  ARRIVED_VIA,
  NAME_MAX,
  NOTE_MAX,
  approveAll,
  canApproveAll,
  commentsFromYou,
  say,
  requestsWithoutReason,
  reviewCounts,
  reviewSummary,
  type ArrivedVia,
  type Verdict,
} from "@/lib/review-rules";
import { recordReview } from "@/app/review-actions";
import { trackNumber } from "@/lib/project-rules";

export type RecordReviewHandle = { open: () => void };

export type RecordTrack = { id: string; title: string; versionId: string; versionNumber: number };

const textarea =
  "w-full rounded-control border border-line-active bg-surface px-2.5 py-2 text-sm text-foreground placeholder:text-subtle hover:border-subtle focus-visible:border-focus-ring focus-visible:outline-offset-0";

/**
 * "Record client review…" (ADR 0020, #178, mockup A): a studio member records what their client said outside
 * Mixdown, with the client's own controls (Approve / Request changes per track, their note), then a
 * confirm step: the client's name (from the project's client), how it arrived, and a tick that they really said it.
 * Saved with the member as recorded_by; the page then refreshes to show "J.M. · recorded by R.G.". What should change
 * goes in comments or their note (#292): a track marked Request changes needs the member's own comment on its current
 * version; their note doesn't count (#637). Approve all, with Undo, on a project with several tracks (#518). Opened from the project's ⋯ menu (#462).
 */
export const RecordReviewDialog = forwardRef<
  RecordReviewHandle,
  {
  /** This member's own comments on each track's current version (#292), by track id; fresh after each comment. */
  myComments: Record<string, number>;
  projectId: string;
  /** Tracks with a mix, at their current version. */
  tracks: RecordTrack[];
  /** Every track in the project, in order: the numbers (a reorder refreshes the page, ADR 0022). */
  trackIds: string[];
    clientName: string | null;
  }
>(function RecordReviewDialog({ projectId, tracks: unordered, trackIds, clientName, myComments }, ref) {
  const order = trackIds;
  const numberOf = (id: string) => trackNumber(Math.max(0, order.indexOf(id)));
  const tracks = [...unordered].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const ids = { title: useId(), note: useId(), name: useId(), tick: useId() };
  const [step, setStep] = useState<"picks" | "confirm">("picks");
  const [picks, setPicks] = useState<Record<string, Verdict | undefined>>({});
  // Undo for Approve all: the picks it replaced, until the member changes a track themselves (as on the client's review).
  const [undo, setUndo] = useState<Record<string, Verdict | undefined> | null>(null);
  const [shown, setShown] = useState(false); // Next was pressed with a reason missing
  const [note, setNote] = useState("");
  const [name, setName] = useState(clientName ?? "");
  const [via, setVia] = useState<ArrivedVia | null>(null);
  const [ticked, setTicked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const listed = tracks.map((t) => t.id);
  const chosen = tracks.filter((t) => picks[t.id]);
  const verdicts = chosen.map((t) => ({
    trackId: t.id,
    versionId: t.versionId,
    verdict: picks[t.id]!,
  }));
  const missing = requestsWithoutReason(verdicts, myComments);
  const counts = reviewCounts(listed, picks);
  const clientLabel = name.trim() || "Your client";

  useImperativeHandle(ref, () => ({
    open() {
      // Rendered first, so the dialog opens on step 1 even if it was closed on step 2 (#901).
      flushSync(() => {
        setStep("picks");
        setPicks({});
        setUndo(null);
        setShown(false);
        setNote("");
        setName(clientName ?? "");
        setVia(null);
        setTicked(false);
        setError(null);
      });
      openAtFirstControl(dialogRef.current, headingRef.current);
    },
  }));

  function toggleApproveAll() {
    if (undo) {
      setPicks(undo);
      setUndo(null);
      return;
    }
    setUndo(picks);
    setPicks(approveAll(listed, picks));
    setShown(false);
    setError(null);
  }

  /** Next and Back: the pressed button goes with its step, so focus moves to the new step's heading (#901). */
  function goTo(to: "picks" | "confirm") {
    flushSync(() => setStep(to));
    focusHeading(headingRef.current);
  }

  function next() {
    if (!chosen.length && !note.trim()) return setError("Pick Approve or Request changes on at least one track, or write their note.");
    setShown(missing.length > 0);
    if (missing.length) return setError("Say what should change: comment on each track marked Request changes.");
    setError(null);
    goTo("confirm");
  }

  async function record() {
    setPending(true);
    setError(null);
    try {
      const body = await recordReview(projectId, { verdicts, note, clientName: name, arrivedVia: via });
      if (!body.ok) {
        setError(body.error);
        return;
      }
      dialogRef.current?.close();
    } catch {
      setError("Couldn't record the review. Check your connection and try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={ids.title}
      onCancel={(e) => {
        if (pending) e.preventDefault();
      }}
      className="m-auto w-[560px] max-w-[calc(100%-2rem)] rounded-card border border-line-strong bg-surface-raised p-5 text-foreground shadow-popover backdrop:bg-scrim max-sm:mb-0 max-sm:w-full max-sm:max-w-full max-sm:rounded-b-none"
    >
      {step === "picks" ? (
        <form
          className="flex flex-col gap-3.5"
          onSubmit={(e) => {
            e.preventDefault();
            next();
          }}
        >
          <h2 ref={headingRef} id={ids.title} className="text-heading font-semibold">
            Record a review for your client
          </h2>
          <p className="text-sm text-muted">
            For a review your client gave outside Mixdown: by email, text or a call. Pick what they said about each
            track&apos;s current version.
          </p>
          {trackIds.length > 1 && (
            <div className="-mb-1.5 flex items-center justify-end gap-2.5 text-xs">
              <span role="status" className="text-success">
                {undo && "All approved"}
              </span>
              {/* One button that changes its label, so keyboard focus stays on it. */}
              <Button
                variant={undo ? "subtle-link" : "link"}
                className="text-xs"
                disabled={!undo && !canApproveAll(listed, picks)}
                onClick={toggleApproveAll}
              >
                {undo ? "Undo" : "Approve all"}
              </Button>
            </div>
          )}
          <ul className="flex flex-col rounded-control border border-line text-sm" aria-label="Tracks">
            {tracks.map((t) => (
              <li key={t.id} className="flex flex-col gap-2 border-t border-line px-3 py-2.5 first:border-t-0">
                {/* A long title wraps and Approve / Request changes stay at the right (#700, S18). On a phone the pair
                    may need its own line: it still sits at the right. */}
                <div className="flex items-center gap-2 max-sm:flex-wrap">
                  <span className="flex min-w-0 flex-1 items-baseline gap-2.5 max-sm:basis-auto">
                    <span className="shrink-0 font-mono text-subtle">{numberOf(t.id)}</span>
                    <span className="min-w-0 font-medium break-words">{t.title}</span>
                    <span className="shrink-0 font-mono text-xs text-subtle">v{t.versionNumber}</span>
                  </span>
                  <span className="ml-auto shrink-0">
                    <VerdictToggle
                      title={t.title}
                      label={`Client's review of ${t.title}`}
                      value={picks[t.id]}
                      onChange={(v) => {
                        setUndo(null);
                        setPicks((p) => ({ ...p, [t.id]: v }));
                      }}
                    />
                  </span>
                </div>
                {picks[t.id] === "request_changes" &&
                  ((myComments[t.id] ?? 0) > 0 ? (
                    <p className="text-xs text-muted">
                      <span className="font-medium text-foreground">{commentsFromYou(myComments[t.id])}</span> on v{t.versionNumber}{" "}
                      {say(myComments[t.id])} what should change.
                    </p>
                  ) : (
                    <p className={cx("text-xs", shown && missing.includes(t.id) ? "text-danger" : "text-subtle")}>
                      Comment on {t.title} first with what they asked for.
                    </p>
                  ))}
              </li>
            ))}
          </ul>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={ids.note} className="text-sm font-medium">
              Their note <span className="font-normal text-subtle">(optional)</span>
            </label>
            <textarea
              id={ids.note}
              rows={2}
              maxLength={NOTE_MAX}
              value={note}
              placeholder="What did they say about the project as a whole?"
              onChange={(e) => setNote(e.target.value)}
              className={cx(textarea, "min-h-14")}
            />
          </div>
          {error && <ErrorText>{error}</ErrorText>}
          <div className="flex items-center justify-between gap-3 max-sm:flex-col-reverse max-sm:items-stretch">
            <Button variant="link" onClick={() => dialogRef.current?.close()}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Next
            </Button>
          </div>
        </form>
      ) : (
        <form
          className="flex flex-col gap-3.5"
          onSubmit={(e) => {
            e.preventDefault();
            record();
          }}
        >
          <h2 ref={headingRef} id={ids.title} className="text-heading font-semibold">
            Record this review for your client?
          </h2>
          <p className="text-sm text-muted">
            {reviewSummary(counts).replace("Just your note", "Just their note")} Your studio sees it as recorded by you; your
            client sees it as recorded by the studio.
          </p>
          {chosen.length > 0 && (
            <ul className="flex flex-col rounded-control border border-line text-sm" aria-label="Verdicts">
              {chosen.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-2.5 border-t border-line px-3 py-2 first:border-t-0">
                  <span className="min-w-0 break-words">
                    <span className="mr-2.5 font-mono text-subtle">{numberOf(t.id)}</span>
                    <span className="font-medium">{t.title}</span>{" "}
                    <span className="font-mono text-xs text-subtle">v{t.versionNumber}</span>
                  </span>
                  <span className="shrink-0">
                    {picks[t.id] === "approve" ? <Tag tone="success">Approve</Tag> : <Tag tone="danger">Request changes</Tag>}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-col gap-1">
            <label htmlFor={ids.name} className="text-sm font-medium">
              Client&apos;s name
            </label>
            <Input id={ids.name} value={name} maxLength={NAME_MAX} required onChange={(e) => setName(e.target.value)} busy={pending} />
            <span className="text-xs text-subtle">
              {clientName ? "Filled in from the project's client. " : ""}Shown as &ldquo;{clientLabel} · recorded by you&rdquo;.
            </span>
          </div>
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1.5 text-sm font-medium">
              How it arrived <span className="font-normal text-subtle">(optional)</span>
            </legend>
            <div className="flex flex-wrap gap-1.5">
              {ARRIVED_VIA.map((a) => (
                <button
                  key={a.value}
                  type="button"
                  aria-pressed={via === a.value}
                  onClick={() => setVia(via === a.value ? null : a.value)}
                  disabled={pending}
                  className={cx(
                    "rounded-full px-2.5 py-1 text-xs ring-1 ring-inset",
                    via === a.value ? "bg-accent-surface text-accent-text ring-accent-line" : "text-muted ring-line-strong hover:text-foreground",
                  )}
                >
                  {a.label}
                </button>
              ))}
            </div>
          </fieldset>
          <label htmlFor={ids.tick} className="flex items-start gap-2.5 text-sm text-muted">
            <input
              id={ids.tick}
              type="checkbox"
              checked={ticked}
              onChange={(e) => setTicked(e.target.checked)}
              disabled={pending}
              className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]"
            />
            <span>{clientLabel} gave this review outside Mixdown. Only record what your client actually said.</span>
          </label>
          {error && <ErrorText>{error}</ErrorText>}
          <div className="flex items-center justify-between gap-3 max-sm:flex-col-reverse max-sm:items-stretch">
            <Button variant="link" onClick={() => goTo("picks")} disabled={pending}>
              Back
            </Button>
            <Button type="submit" variant="primary" disabled={!ticked || !name.trim() || pending}>
              {pending ? "Recording…" : "Record review"}
            </Button>
          </div>
        </form>
      )}
    </dialog>
  );
});
