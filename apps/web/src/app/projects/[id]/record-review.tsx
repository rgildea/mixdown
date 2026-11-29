"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, ErrorText, Input, Tag, cx } from "@/components/ui";
import { VerdictToggle } from "@/components/verdict-toggle";
import {
  ARRIVED_VIA,
  NAME_MAX,
  NOTE_MAX,
  commentsFromYou,
  requestsWithoutReason,
  reviewCounts,
  reviewSummary,
  type ArrivedVia,
  type Verdict,
} from "@/lib/review-rules";
import type { ReviewResult } from "@/lib/reviews";
import { trackNumber } from "@/lib/project-rules";
import { useTrackOrder } from "./track-order";
import { COMMENT_COUNTS_EVENT, type CommentCounts } from "@/components/mix-review";

export type RecordTrack = { id: string; title: string; versionId: string; versionNumber: number };

const textarea =
  "w-full rounded-control border border-line-strong bg-surface px-2.5 py-2 text-sm text-foreground placeholder:text-faint hover:border-line-active focus-visible:border-focus-ring focus-visible:outline-offset-0";

/**
 * "Record client review…" (ADR 0020, #178, mockup A): a studio member records what their client said outside
 * Mixdown, with the client's own controls (Approve / Request changes per track, their note), then a
 * confirm step: the client's name (from the project's client), how it arrived, and a tick that they really said it.
 * Saved with the member as recorded_by; the page then refreshes to show "J.M. · recorded by R.G.". What should change
 * goes in comments or their note (#292): a track marked Request changes needs the member's own comment on its current
 * version, or the note.
 */
export function RecordReview({
  projectId,
  tracks: unordered,
  trackIds,
  clientName,
  myComments,
}: {
  /** This member's own comments on each track's current version (#292), by song id; kept live as they comment. */
  myComments: Record<string, number>;
  projectId: string;
  /** Tracks with a mix, at their current version. */
  tracks: RecordTrack[];
  /** Every track in the project, in order: the numbers, which follow a reorder without a refresh (#288). */
  trackIds: string[];
  clientName: string | null;
}) {
  const order = useTrackOrder(projectId, trackIds);
  const numberOf = (id: string) => trackNumber(Math.max(0, order.indexOf(id)));
  const tracks = [...unordered].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const ids = { title: useId(), note: useId(), name: useId(), tick: useId() };
  const [step, setStep] = useState<"picks" | "confirm">("picks");
  const [picks, setPicks] = useState<Record<string, Verdict | undefined>>({});
  const [commented, setCommented] = useState(myComments);
  useEffect(() => {
    const on = (e: Event) => {
      const { songId, mine: counts } = (e as CustomEvent<CommentCounts>).detail;
      const cur = unordered.find((t) => t.id === songId)?.versionId;
      if (cur) setCommented((c) => (c[songId] === (counts[cur] ?? 0) ? c : { ...c, [songId]: counts[cur] ?? 0 }));
    };
    window.addEventListener(COMMENT_COUNTS_EVENT, on);
    return () => window.removeEventListener(COMMENT_COUNTS_EVENT, on);
  }, [unordered]);
  const [shown, setShown] = useState(false); // Next was pressed with a reason missing
  const [note, setNote] = useState("");
  const [name, setName] = useState(clientName ?? "");
  const [via, setVia] = useState<ArrivedVia | null>(null);
  const [ticked, setTicked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const chosen = tracks.filter((t) => picks[t.id]);
  const verdicts = chosen.map((t) => ({
    songId: t.id,
    versionId: t.versionId,
    verdict: picks[t.id]!,
  }));
  const missing = requestsWithoutReason(verdicts, commented, note);
  const counts = reviewCounts(tracks.map((t) => t.id), picks);
  const clientLabel = name.trim() || "Your client";

  function open() {
    setStep("picks");
    setPicks({});
    setShown(false);
    setNote("");
    setName(clientName ?? "");
    setVia(null);
    setTicked(false);
    setError(null);
    dialogRef.current?.showModal();
  }

  function next() {
    if (!chosen.length && !note.trim()) return setError("Pick Approve or Request changes on at least one track, or write their note.");
    setShown(missing.length > 0);
    if (missing.length) return setError("Say what should change: comment on each track marked Request changes, or write it in their note.");
    setError(null);
    setStep("confirm");
  }

  async function record() {
    setPending(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/review/record`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ verdicts, note, clientName: name, arrivedVia: via }),
      });
      const body = (await res.json().catch(() => null)) as ReviewResult | null;
      if (!res.ok || !body?.ok) {
        setError(body && !body.ok ? body.error : "Couldn't record the review. Try again.");
        return;
      }
      dialogRef.current?.close();
      router.refresh();
    } catch {
      setError("Couldn't record the review. Check your connection and try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <Button onClick={open} disabled={!tracks.length}>
        Record client review…
      </Button>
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
            <h2 id={ids.title} className="text-heading font-semibold">
              Record a review for your client
            </h2>
            <p className="text-sm text-muted">
              For a review your client gave outside Mixdown: by email, text or a call. Pick what they said about each
              track&apos;s current version.
            </p>
            <ul className="flex flex-col rounded-control border border-line text-sm" aria-label="Tracks">
              {tracks.map((t) => (
                <li key={t.id} className="flex flex-col gap-2 border-t border-line px-3 py-2.5 first:border-t-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex min-w-0 items-baseline gap-2.5">
                      <span className="font-mono text-subtle">{numberOf(t.id)}</span>
                      <span className="truncate font-medium">{t.title}</span>
                      <span className="font-mono text-xs text-subtle">v{t.versionNumber}</span>
                    </span>
                    <VerdictToggle
                      title={t.title}
                      label={`Client's review of ${t.title}`}
                      value={picks[t.id]}
                      onChange={(v) => setPicks((p) => ({ ...p, [t.id]: v }))}
                    />
                  </div>
                  {picks[t.id] === "request_changes" &&
                    ((commented[t.id] ?? 0) > 0 ? (
                      <p className="text-xs text-muted">
                        <span className="font-medium text-foreground">{commentsFromYou(commented[t.id])}</span> on v{t.versionNumber} say
                        what should change.
                      </p>
                    ) : (
                      <p className={cx("text-xs", shown && missing.includes(t.id) ? "text-danger" : "text-subtle")}>
                        Write what they asked for in their note below, or comment on {t.title} first.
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
                aria-invalid={shown && missing.length > 0 ? true : undefined}
                className={cx(textarea, "min-h-14", shown && missing.length > 0 && "border-danger")}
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
            <h2 id={ids.title} className="text-heading font-semibold">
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
                    <span>
                      <span className="mr-2.5 font-mono text-subtle">{numberOf(t.id)}</span>
                      <span className="font-medium">{t.title}</span>{" "}
                      <span className="font-mono text-xs text-subtle">v{t.versionNumber}</span>
                    </span>
                    {picks[t.id] === "approve" ? <Tag tone="success">Approve</Tag> : <Tag tone="danger">Request changes</Tag>}
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-col gap-1">
              <label htmlFor={ids.name} className="text-sm font-medium">
                Client&apos;s name
              </label>
              <Input id={ids.name} value={name} maxLength={NAME_MAX} required onChange={(e) => setName(e.target.value)} disabled={pending} />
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
              <Button variant="link" onClick={() => setStep("picks")} disabled={pending}>
                Back
              </Button>
              <Button type="submit" variant="primary" disabled={!ticked || !name.trim() || pending}>
                {pending ? "Recording…" : "Record review"}
              </Button>
            </div>
          </form>
        )}
      </dialog>
    </>
  );
}
