"use client";

import { useState } from "react";
import Link from "next/link";
import { Tag, cx } from "@/components/ui";
import { formatDuration } from "@/lib/waveform-rules";
import { trackNumber } from "@/lib/project-rules";
import { trackStatus, withdrawnLine, type TrackStatus } from "@/lib/review-rules";
import { StatusCell, WithdrawnLine } from "@/components/review-status";
import { focusOnMount } from "@/components/step-focus";
import { AccountOffer, AccountOfferDone, useAccountOffer } from "./account-offer";
import { VersionEmailCard, type VersionEmailState } from "./version-emails";
import { FileDownload } from "@/components/delivery-files";
import { useReview, type ReviewTrack } from "./review-context";

export type { ReviewTrack };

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
 * The client's track sheet (#20, #624 mockup B2): for moving between tracks, each row with the client's pick as a tag
 * while they review, else the track's status (review C4: one line a row, no Withdraw here). Picking happens in the
 * player (ReviewVerdict); the bar sends. A one-track project shows no sheet. Under it: the offer of an account once a
 * guest's review is sent (#1008), and the new-version email (#262).
 */
export function ReviewSheet({
  versionEmail = null,
  signIn,
  checksumsOnRecord = false,
}: {
  /** Every released track is the approved file (#583): the line under the list points to the checksums (#603). */
  checksumsOnRecord?: boolean;
  /** The client's new-version email (#262): null for a studio member, who gets no card. */
  versionEmail?: VersionEmailState | null;
  /** Whether the client is a guest, who can still make an account (#1008), and the captcha for its email. */
  signIn: { guest: boolean; captchaKey: string | null };
}) {
  const r = useReview();
  const { tracks, open, projectId, recordHref, studio } = r;
  const reviewing = r.mode === "reviewing";
  const offer = useAccountOffer({ projectId, guest: signIn.guest && r.canReview, justSent: r.justSent !== null });
  const [notNow, setNotNow] = useState(false);

  // Released files (#603): each track downloads from its own row.
  const files = tracks.some((t) => t.file);
  const cell = (t: ReviewTrack) => {
    if (!t.currentVersionId) return reviewing ? <span className="text-xs text-subtle">Nothing to review</span> : null;
    const st = trackStatus(r.status.get(t.id));
    const picked = reviewing ? r.picks[t.id] : undefined;
    if (picked) return picked === "approve" ? <Tag tone="success">Approve</Tag> : <Tag tone="danger">Request changes</Tag>;
    if (r.newMixes.some((m) => m.trackId === t.id))
      return (
        <>
          <Tag tone="accent">New mix</Tag>
          {/* Someone else's verdict on the new mix still shows. */}
          {st.kind !== "review" && <StatusCell status={st} />}
        </>
      );
    if (reviewing && notReviewed(st)) return <span className="text-xs text-subtle">Not reviewed</span>;
    return <StatusCell status={st} />;
  };

  const sheet = r.single ? null : (
    <div id="tracks" className="flex scroll-mt-4 flex-col gap-2">
      <div className="overflow-hidden rounded-card border border-line bg-surface">
        <table className="w-full table-fixed border-collapse text-left" aria-label="Tracks">
          <thead className="bg-surface-sunken font-mono text-xs text-subtle">
            <tr className="border-b border-line">
              <th scope="col" className="w-14 px-4 py-2 font-normal">TRK</th>
              <th scope="col" className="px-4 py-2 font-normal">TITLE</th>
              <th scope="col" className="w-20 px-4 py-2 font-normal">LENGTH</th>
              <th scope="col" className="w-[300px] px-4 py-2 font-normal max-sm:hidden">
                {reviewing ? "YOUR REVIEW" : "STATUS"}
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
              const w = withdrawnLine(r.status.get(t.id), t.currentVersionId);
              return (
                <tr
                  key={t.id}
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
                      // Like the player's Next (#626): the page's deck carries playback into the track (#432); the page stays put.
                      <Link
                        href={`/review/${projectId}?track=${t.id}`}
                        scroll={false}
                        className="block truncate font-medium underline decoration-line-strong underline-offset-4 hover:decoration-line-active"
                      >
                        {t.title}
                      </Link>
                    ) : (
                      <span className="block truncate text-subtle">{t.title}</span>
                    )}
                    {!playable && <span className="block text-xs text-subtle">No mix yet</span>}
                    {w && <WithdrawnLine withdrawn={w} href={`${recordHref}#track-${t.id}`} />}
                    {/* Two lines a row on a phone (review C9): the tag under the title. */}
                    {playable && <div className="mt-1.5 flex flex-wrap items-center gap-1.5 sm:hidden">{cell(t)}</div>}
                  </td>
                  <td className="px-4 py-2.5 align-top font-mono text-sm text-subtle sm:align-middle">
                    {t.durationMs === null ? "—" : formatDuration(t.durationMs)}
                  </td>
                  <td className="px-4 py-2.5 max-sm:hidden" data-testid="sheet-status">
                    <span className="flex flex-wrap items-center gap-1.5">{cell(t)}</span>
                  </td>
                  {files && <td className="px-4 py-2.5 align-top sm:align-middle">{t.file && <FileDownload file={t.file} />}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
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

  return (
    <>
      {sheet}
      {!r.canReview && (
        <p className="text-sm text-subtle">You&apos;re a member of this studio, so you see status here. Your client submits reviews on this page.</p>
      )}
      {offer.asking && (
        <AccountOffer
          projectId={projectId}
          studio={studio}
          captchaKey={signIn.captchaKey}
          canAskUpdates={!!versionEmail && !versionEmail.email && !versionEmail.atCap}
          onDone={offer.setDone}
          onClose={() => {
            offer.close();
            setNotNow(true);
          }}
        />
      )}
      {offer.done && <AccountOfferDone {...offer.done} />}
      {/* Always for a client, so one who only listens can opt in too (#262). While the offer asks, its tick stands in for the
          line, so the page asks one thing (#539 finding 5). Not now took its button with it: the focus goes here. */}
      {versionEmail && r.canReview && (!offer.asking || versionEmail.email) && (
        <div tabIndex={-1} ref={notNow ? focusOnMount : undefined} className="outline-none">
          <VersionEmailCard projectId={projectId} studio={studio} state={versionEmail} />
        </div>
      )}
    </>
  );
}

/** Nobody has said anything on the current mix yet: "Not reviewed" while the client picks (mockup B2). */
function notReviewed(st: TrackStatus): boolean {
  return st.kind === "review" && st.approvedVersion === null;
}
