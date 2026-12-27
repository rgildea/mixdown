import Link from "next/link";
import { EmptyState, Tag, cx } from "@/components/ui";
import { LocalDate, LocalOffset, PrintedAt } from "@/components/local-date";
import { PrintButton } from "@/components/print-button";
import { trackNumber } from "@/lib/project-rules";
import {
  actionLabel,
  nameList,
  recordedFor,
  recordReviews,
  reviewDecided,
  shortHash,
  unplayedNote,
  type RecordReview,
  type RecordRow,
  type RecordSummary,
} from "@/lib/review-rules";

export type RecordTrack = { id: string; title: string; index: number; rows: RecordRow[]; summary: RecordSummary };

const GRID = "sm:grid sm:grid-cols-[104px_44px_minmax(0,1fr)_140px_116px] sm:gap-x-4";

/**
 * The approval record (#235, mockup A): a Reviews block with each review once, newest first, and its note (#466 B), then
 * one block per track in project order, its summary in the header (the project page's status), then every approval and
 * change request, oldest first: when, version, what, who ("guest" marks a typed, unverified name) and the file's SHA-256. A withdrawn approval stays in place, greyed.
 * Shared by the studio's page and the client's; the print stylesheet swaps the screen blocks for a plain paper layout
 * (full hashes, printed time and time zone). Times are the viewer's own (client components).
 */
export function ApprovalRecord({
  back,
  title,
  meta,
  printMeta,
  tracks,
  studio = false,
}: {
  back: { href: string; label: string };
  title: string;
  /** "Night drive · The Lanterns · 3 tracks · 2 of 3 approved" */
  meta: string;
  /** The printed header's line, with the studio's name: "The Lanterns · Northside Studio · 3 tracks · 2 of 3 approved" */
  printMeta: string;
  tracks: RecordTrack[];
  /** The studio's own page: cautions about verdicts with no play recorded show (#956), on screen only: the print goes to clients. */
  studio?: boolean;
}) {
  const any = tracks.some((t) => t.rows.length > 0);
  const reviews = recordReviews(tracks.flatMap((t) => t.rows));
  return (
    <>
      <div className="flex flex-col gap-6 print:hidden">
        <div className="flex items-end justify-between gap-4 max-sm:flex-col max-sm:items-stretch">
          <div className="flex flex-col gap-1">
            <Link href={back.href} className="text-sm text-subtle hover:text-foreground">
              ← {back.label}
            </Link>
            <h1 className="text-title font-semibold">Approval record</h1>
            <p className="text-sm text-subtle">{meta}</p>
          </div>
          {any && <PrintButton />}
        </div>
        {!any ? (
          <EmptyState title="No reviews yet." description="Every approval and change request on this project is listed here." />
        ) : (
          <>
            <ReviewsBlock reviews={reviews} />
            {tracks.map((t) => (
              <TrackBlock key={t.id} track={t} studio={studio} />
            ))}
            <p className="text-sm text-subtle">
              Times are in your time zone (<LocalOffset />). &ldquo;guest&rdquo; marks a name the reviewer typed, which Mixdown
              can&apos;t verify. The file hash identifies the exact file that was reviewed.
            </p>
          </>
        )}
      </div>
      {any && <PrintedRecord title={title} meta={printMeta} tracks={tracks} reviews={reviews} />}
    </>
  );
}

function Summary({ s, paper = false }: { s: RecordSummary; paper?: boolean }) {
  if (s.kind === "none") return <span>No mix yet</span>;
  const words =
    s.kind === "approved" ? (
      <>
        v{s.version} by {s.by}
        {paper && s.guest && " (guest)"}
        {s.approvedAt && (
          <>
            , <LocalDate iso={s.approvedAt} format="day" />
          </>
        )}
        {s.requestedBy.length > 0 && ` · changes requested by ${nameList(s.requestedBy)}`}
      </>
    ) : s.kind === "changes" ? (
      <>on v{s.version}</>
    ) : s.earlier ? (
      <>
        on v{s.earlier.version} · v{s.version} not reviewed yet
      </>
    ) : (
      <>v{s.version} not reviewed yet</>
    );
  const tag =
    s.kind === "approved" || (s.kind === "review" && s.earlier?.action === "approve")
      ? { tone: "success" as const, text: "Approved" }
      : s.kind === "changes" || (s.kind === "review" && s.earlier?.action === "request_changes")
        ? { tone: "danger" as const, text: "Changes requested" }
        : { tone: "neutral" as const, text: "In review" };
  if (paper) {
    return (
      <>
        {tag.text}
        {s.kind === "approved" ? ": " : " "}
        {words}
      </>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
      <Tag tone={tag.tone}>{tag.text}</Tag>
      <span>{words}</span>
    </span>
  );
}

/** Each review once, newest first (#466 B): when, who, what it decided across the tracks, and its note. */
function ReviewsBlock({ reviews }: { reviews: RecordReview[] }) {
  return (
    <section aria-label="Reviews" className="overflow-hidden rounded-card border border-line bg-surface">
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-line px-4 py-3">
        <h2 className="font-semibold">Reviews</h2>
        <span className="text-sm text-subtle">
          {reviews.length === 1 ? "1 review" : `${reviews.length} reviews`} · newest first
        </span>
      </header>
      <ol aria-label="Reviews, newest first">
        {reviews.map((r) => (
          <li key={r.id} data-testid="record-review" className="flex flex-col gap-1.5 border-t border-line px-4 py-3 first:border-t-0">
            <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm text-subtle">
              <span className="font-mono">
                <LocalDate iso={r.at} format="dayTime" />
              </span>
              <span>
                <span className="text-foreground">{r.name}</span>
                {r.recorder ? (
                  <span className="ml-1">recorded by {r.recorder}</span>
                ) : (
                  <span className="ml-1 text-xs text-subtle">guest</span>
                )}
              </span>
              <span>{reviewDecided(r)}</span>
            </p>
            {r.note && (
              <p className="border-l-2 border-line-strong pl-2.5 whitespace-pre-wrap break-words text-foreground">
                &ldquo;{r.note}&rdquo;
              </p>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

function TrackBlock({ track: t, studio }: { track: RecordTrack; studio: boolean }) {
  return (
    <section
      id={`track-${t.id}`}
      aria-label={t.title}
      className="scroll-mt-6 overflow-hidden rounded-card border border-line bg-surface target:border-line-active"
    >
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-line px-4 py-3">
        <h2 className="min-w-0 break-words font-semibold">
          <span className="mr-2.5 font-mono font-medium text-subtle">{trackNumber(t.index)}</span>
          {t.title}
        </h2>
        <span className="text-sm text-subtle">
          <Summary s={t.summary} />
        </span>
      </header>
      {t.rows.length === 0 ? (
        <p className="px-4 py-3 text-sm text-subtle">No reviews of this track yet.</p>
      ) : (
        <>
          <div aria-hidden="true" className={cx(GRID, "hidden bg-surface-sunken px-4 py-2 font-mono text-xs text-subtle")}>
            <span>WHEN</span>
            <span>VER</span>
            <span>WHAT</span>
            <span>WHO</span>
            <span>FILE SHA-256</span>
          </div>
          <ol aria-label={`Reviews of ${t.title}`}>
            {t.rows.map((r) => (
              <Entry key={r.action_id} r={r} unplayed={studio ? unplayedNote(r) : null} />
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

function Entry({ r, unplayed }: { r: RecordRow; unplayed: string | null }) {
  const withdrawn = r.action === "approve" && r.withdrawn_at !== null;
  const recorded = recordedFor(r);
  const hash = shortHash(r.file_sha256);
  return (
    <li
      data-testid="record-entry"
      className={cx(GRID, "flex flex-col gap-0.5 border-t border-line px-4 py-3 first:border-t-0 sm:first:border-t", withdrawn && "text-subtle")}
    >
      {/* Phone: when and version on one line, the hash at its end (mockup 235-phone). */}
      <span className="flex justify-between gap-3 font-mono text-sm text-subtle sm:contents">
        <span className="sm:block">
          <LocalDate iso={r.created_at} format="dayTime" />
          <span className="sm:hidden"> · v{r.version_number}</span>
        </span>
        <span className="max-sm:hidden">v{r.version_number}</span>
        <span className="font-mono text-xs sm:hidden" title={r.file_sha256 ?? undefined}>
          {hash}
        </span>
      </span>
      <span className="min-w-0 break-words text-sm">
        {withdrawn ? (
          <>
            <span>{actionLabel(r.action)}</span> ·{" "}
            <b className="font-semibold text-foreground">
              withdrawn <LocalDate iso={r.withdrawn_at!} format="dayTime" />
            </b>
            <span className="block">Withdrawn by {r.withdrawn_by}</span>
          </>
        ) : (
          <span className={r.action === "approve" ? "text-success" : "text-danger"}>{actionLabel(r.action)}</span>
        )}
        {unplayed && <span className="block text-accent-text">{unplayed}</span>}
        {/* The review's note is in the Reviews block, once (#466 B). */}
        {recorded && <span className={cx("block", withdrawn ? "text-subtle" : "text-muted")}>{recorded}</span>}
      </span>
      <span className="min-w-0 break-words text-sm">
        <span className={withdrawn ? undefined : "text-foreground"}>{r.display_name}</span>
        {!r.recorder && <span className="ml-1 text-xs text-subtle">guest</span>}
      </span>
      <span className="font-mono text-xs text-subtle max-sm:hidden sm:pt-0.5" title={r.file_sha256 ?? undefined}>
        {hash ?? "—"}
      </span>
    </li>
  );
}

/** The paper layout (mockup 235-print): shown only when printing. */
function PrintedRecord({ title, meta, tracks, reviews }: { title: string; meta: string; tracks: RecordTrack[]; reviews: RecordReview[] }) {
  return (
    <div className="hidden text-sm print:block">
      <div className="mb-6 flex items-start justify-between gap-6">
        <div>
          <h1 className="text-heading font-semibold">{title}: approval record</h1>
          <p className="text-subtle">{meta}</p>
        </div>
        <p className="text-right text-subtle">
          <PrintedAt />
        </p>
      </div>
      <section className="mb-6 break-inside-avoid">
        <h2 className="mb-1 font-semibold">Reviews</h2>
        {reviews.map((r) => (
          <div key={r.id} className="border-b border-line py-1.5">
            <p>
              <LocalDate iso={r.at} format="dayTime" /> · {r.name}
              {r.recorder ? `, recorded by ${r.recorder}` : " (guest)"} · {reviewDecided(r)}
            </p>
            {r.note && <p className="whitespace-pre-wrap break-words">&ldquo;{r.note}&rdquo;</p>}
          </div>
        ))}
      </section>
      {tracks.map((t) => (
        <section key={t.id} className="mb-6 break-inside-avoid">
          <h2 className="font-semibold">
            {trackNumber(t.index)} {t.title}
          </h2>
          <p className="mb-2 text-subtle">
            <Summary s={t.summary} paper />
          </p>
          {t.rows.length === 0 ? (
            <p className="text-subtle">No reviews of this track yet.</p>
          ) : (
            <table className="w-full border-collapse text-left align-top">
              <thead className="font-mono text-xs text-subtle">
                <tr className="border-b border-line-strong">
                  <th className="w-[88px] py-1.5 pr-3 font-normal">WHEN</th>
                  <th className="w-[36px] py-1.5 pr-3 font-normal">VER</th>
                  <th className="py-1.5 pr-3 font-normal">WHAT</th>
                  <th className="w-[72px] py-1.5 pr-3 font-normal">WHO</th>
                  <th className="w-[160px] py-1.5 font-normal">FILE SHA-256</th>
                </tr>
              </thead>
              <tbody>
                {t.rows.map((r) => {
                  const recorded = recordedFor(r);
                  return (
                    <tr key={r.action_id} className="border-b border-line align-top">
                      <td className="py-2 pr-3">
                        <LocalDate iso={r.created_at} format="dayTime" />
                      </td>
                      <td className="py-2 pr-3">v{r.version_number}</td>
                      <td className="whitespace-pre-wrap break-words py-2 pr-3">
                        {actionLabel(r.action)}
                        {r.action === "approve" && r.withdrawn_at && (
                          <>
                            , withdrawn <LocalDate iso={r.withdrawn_at} format="dayTime" /> by {r.withdrawn_by}
                          </>
                        )}
                        {recorded && `, ${recorded[0].toLowerCase()}${recorded.slice(1)}`}
                      </td>
                      <td className="break-words py-2 pr-3">
                        {r.display_name}
                        {!r.recorder && " (guest)"}
                      </td>
                      <td className="break-all py-2 font-mono text-[10px] leading-[14px]">{r.file_sha256 ?? "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
      ))}
      <p className="mt-4 border-t border-line pt-2 text-xs text-subtle">
        Guest names are typed by the reviewer and not verified. Hashes identify the exact file reviewed. Times are in the
        time zone printed above.
      </p>
    </div>
  );
}
