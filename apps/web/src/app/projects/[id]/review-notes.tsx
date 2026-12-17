import { LocalDate } from "@/components/local-date";
import { arrivedPhrase, nameList } from "@/lib/review-rules";

/** One submitted review, as the studio's project page shows it (#290). */
export type ReviewNote = {
  id: string;
  note: string | null;
  displayName: string;
  createdAt: string;
  /** Who recorded it for the client (#178): the viewer's own name, "another member", or null when the client submitted it. */
  recorder: string | null;
  arrivedVia: string | null;
  approved: string[];
  changes: string[];
};

function Meta({ r }: { r: ReviewNote }) {
  return (
    <span className="text-sm text-subtle">
      {[r.displayName, r.recorder && `recorded by ${r.recorder}`, arrivedPhrase(r.arrivedVia)].filter(Boolean).join(" · ")} ·{" "}
      <LocalDate iso={r.createdAt} />
    </span>
  );
}

function Note({ note }: { note: string | null }) {
  return note ? (
    <p className="whitespace-pre-wrap break-words border-l-2 border-line-strong pl-2.5">{note}</p>
  ) : (
    <p className="text-sm text-subtle">No note</p>
  );
}

/**
 * The client's overall review notes (#290, mockup C): the latest review's note, then every earlier review, collapsed.
 * Sits in the track sheet's last row (an album) or in the status block above the player (a single), next to the
 * statuses and track notes, so the latest review's verdicts aren't repeated: the STATUS column says them.
 */
export function ReviewNotes({ reviews, total }: { reviews: readonly ReviewNote[]; /** All submissions, shown or not. */ total: number }) {
  const [latest, ...earlier] = reviews;
  if (!latest) return null;
  const hidden = Math.max(0, total - reviews.length);
  return (
    <section aria-label="Review notes" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-sm font-semibold">Note from the latest review</h2>
        <Meta r={latest} />
      </div>
      <Note note={latest.note} />
      <p className="text-xs text-subtle">
        {latest.recorder
          ? `${latest.recorder === "another member" ? "Another member" : latest.recorder} recorded this for ${latest.displayName}, who reviewed outside Mixdown.`
          : "Names are typed by your client and aren't verified."}
      </p>
      {earlier.length + hidden > 0 && (
        <details className="group">
          <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 text-sm font-medium text-muted hover:text-foreground [&::-webkit-details-marker]:hidden">
            <svg
              aria-hidden="true"
              width="14"
              height="14"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="text-subtle transition-transform group-open:rotate-90"
            >
              <path d="M6 4l4 4-4 4" />
            </svg>
            Earlier reviews <span className="font-mono font-normal text-subtle">{earlier.length + hidden}</span>
          </summary>
          <ul aria-label="Earlier reviews" className="mt-1 flex flex-col">
            {earlier.map((r) => (
              <li key={r.id} className="flex flex-col gap-1.5 border-t border-line py-3 first:border-t-0">
                <Meta r={r} />
                <p className="flex flex-wrap gap-x-3 text-sm">
                  {r.approved.length > 0 && <span className="text-success">Approved {nameList(r.approved)}</span>}
                  {r.changes.length > 0 && <span className="text-danger">Changes requested on {nameList(r.changes)}</span>}
                  {r.approved.length === 0 && r.changes.length === 0 && <span className="text-muted">Left a note</span>}
                </p>
                <Note note={r.note} />
              </li>
            ))}
          </ul>
          {hidden > 0 && (
            <p className="border-t border-line pt-3 text-xs text-subtle">
              Showing the {earlier.length} most recent. {hidden === 1 ? "1 older review isn't" : `${hidden} older reviews aren't`} listed here.
            </p>
          )}
        </details>
      )}
    </section>
  );
}
