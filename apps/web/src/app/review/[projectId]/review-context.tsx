"use client";

import { createContext, use, useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition } from "react";
import {
  draftKey,
  hasDraft,
  myReviewLine,
  readDraft,
  reviewMode,
  type Draft,
  type ReviewMode,
  type ReviewStatusRow,
  type Verdict,
} from "@/lib/review-rules";
import type { NewMix } from "@/lib/new-mix-rules";
import type { TrackFile } from "@/components/delivery-files";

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

type Review = ReturnType<typeof useReviewState>;
const ReviewContext = createContext<Review | null>(null);

/** The client's review on this page (#624): the player's verdict row, the bar, the sheet and the send dialog share it. */
export function useReview(): Review {
  const r = use(ReviewContext);
  if (!r) throw new Error("useReview outside ReviewProvider");
  return r;
}

type Props = {
  projectId: string;
  tracks: ReviewTrack[];
  /** The open track's index, or -1. */
  open: number;
  /** Each track's review status, fresh after every review or withdrawal (ADR 0022). */
  reviewStatus: ReviewStatusRow[];
  initialName: string;
  /** False for a studio member previewing the client view: they see status, and review only through #178. */
  canReview: boolean;
  /** The link's comments-and-reviews switch is off (#230, #639): listening only, status and no verdicts. */
  commentsOff: boolean;
  /** The reviewer's own comments on each track's current version (#292), by track id; fresh after each comment. */
  myComments: Record<string, number>;
  /** The tracks with a new mix for this client (#927), in track order; none for anyone who can't review. */
  newMixes: NewMix[];
  studio: string | null;
  recordHref: string;
  /** Files released or waiting on payment (#583): a client with nothing to change sees the review folded to one line. */
  released: boolean;
};

function useReviewState(p: Props) {
  const { projectId, tracks, reviewStatus: rows } = p;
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
  // Tracks whose current mix has this reviewer's sent change request (#774): not "to go" when they change their review.
  const sentRequests = useMemo(
    () => new Set(rows.filter((r) => r.my_verdict === "request_changes" && !r.my_approval_id).map((r) => r.track_id)),
    [rows],
  );
  const picks = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(draft.picks)
          .filter(([id]) => !mine.has(id))
          .map(([id, x]) => [id, x.verdict]),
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
  const setNote = (note: string) => save({ picks: draft.picks, note });
  const clearDraft = () => writeRaw(key, null);

  // Undo for Approve all: the picks it replaced, until the reviewer changes a track themselves.
  const [undo, setUndo] = useState<Draft["picks"] | null>(null);
  // Tracks marked Request changes that had no reason on Send: red until they get one (a comment), or stop being
  // Request changes.
  const [missing, setMissing] = useState<Set<string>>(new Set());
  const forget = (ids: string[]) =>
    setMissing((m) => (ids.some((id) => m.has(id)) ? new Set([...m].filter((id) => !ids.includes(id))) : m));
  const pick = (id: string, v: Verdict | undefined) => {
    setUndo(null);
    if (v !== "request_changes") forget([id]);
    setPicks({ ...picks, [id]: v });
  };

  // Change your review (review C3): the sent bar opens the review again.
  const [changing, setChanging] = useState(false);
  // Sent in this page view: the bar says so even for a note-only review (it leaves no verdict to read back), and the
  // new-version email is asked once (#262 B).
  const [justSent, setJustSent] = useState<{ at: string; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);

  // A draft kept from before the switch went off (#639) is not an unsent review: nothing can send it now.
  const dirty = !p.commentsOff && hasDraft(draft);
  // When the review on record was sent: the caller's latest verdict on a current version, read back on every visit.
  const onRecord = myReviewLine(tracks, rows);
  const sentAt = onRecord?.at ?? justSent?.at ?? null;
  // A client who only commented hasn't sent a review: their bar stays the unsent review's (#927).
  const waiting = p.newMixes.length > 0 && rows.some((r) => r.my_last_verdict);
  const mode: ReviewMode = reviewMode({ canReview: p.canReview, commentsOff: p.commentsOff, sentAt, dirty, changing, waiting });
  // After release the review stops leading (#583): one line until the client opens it.
  const folded = mode === "reviewing" && p.released && !dirty && !changing;
  // Set by the open track's verdict row: puts the current version on screen and opens its comment box (C6).
  const commentRef = useRef<(() => void) | null>(null);
  const setCommentOnCurrent = (fn: (() => void) | null) => {
    commentRef.current = fn;
  };
  const commentOnCurrent = () => (commentRef.current ?? focusComposer)();

  // Set by RecordPlays (#956): saves what was just heard. A review is sent after it, so its verdicts count it.
  const savePlaysRef = useRef<() => Promise<void>>(async () => {});
  const setSavePlays = (fn: () => Promise<void>) => {
    savePlaysRef.current = fn;
  };
  const savePlays = () => savePlaysRef.current();

  // Leaving the project with an unsent review: the browser's own prompt. Moving between tracks is a client-side
  // navigation, which never fires this, and the draft survives it anyway.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function approveAllPicks(next: Record<string, Verdict | undefined>) {
    setUndo(draft.picks);
    setMissing(new Set());
    setPicks(next);
  }
  function undoApproveAll() {
    if (undo) save({ picks: undo, note: draft.note });
    setUndo(null);
  }

  /** Cancel while changing a sent review (#774): the draft goes, whatever it holds, and the bar says "Review sent". */
  function discard() {
    clearDraft();
    setError(null);
    setUndo(null);
    setMissing(new Set());
    setChanging(false);
  }

  /** Once sent: the draft goes, the bar turns to "Review sent". */
  function sent(name: string) {
    setJustSent({ at: new Date().toISOString(), name });
    setUndo(null);
    setChanging(false);
    setMissing(new Set());
    clearDraft();
  }

  return {
    ...p,
    single,
    draft,
    status,
    mine,
    sentRequests,
    reviewable,
    picks,
    pick,
    setPicks,
    setNote,
    undo,
    approveAllPicks,
    undoApproveAll,
    missing,
    setMissing,
    changing,
    setChanging,
    justSent,
    sent,
    error,
    setError,
    pending,
    startTransition,
    confirming,
    setConfirming,
    dirty,
    sentAt,
    waiting,
    mode,
    folded,
    commentOnCurrent,
    setCommentOnCurrent,
    savePlays,
    setSavePlays,
    discard,
  };
}

/** Holds the client's review for the page (#624). */
export function ReviewProvider({ children, ...p }: Props & { children: React.ReactNode }) {
  const review = useReviewState(p);
  return <ReviewContext value={review}>{children}</ReviewContext>;
}

/** The composer under the player (VersionReview's `data-composer`): Request changes opens it where the client is (C6). */
export function focusComposer() {
  document.querySelector<HTMLTextAreaElement>("[data-composer]")?.focus();
}
