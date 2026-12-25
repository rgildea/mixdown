"use client";

import { use, useEffect } from "react";
import { Button, Tag, cx } from "@/components/ui";
import { PlayerVersionContext } from "@/components/version-review";
import { LocalDate } from "@/components/local-date";
import { StatusCell, WithdrawnLine } from "@/components/review-status";
import { VerdictToggle } from "@/components/verdict-toggle";
import { saidLine } from "@/lib/new-mix-rules";
import { commentsFromYou, nameList, REASON_BELOW, say, trackStatus, withdrawnLine } from "@/lib/review-rules";
import { focusComposer, useReview } from "./review-context";
import { WithdrawMine } from "./withdraw-mine";

/**
 * The open track's verdict, in the player under the transport (#624, mockup B2): "Your review of Low Tide v2" with
 * Approve / Request changes for its current version. Request changes opens the comment box below it when the client
 * hasn't said why yet (review C6). Once sent: the verdict and when (B4). Their own standing approval is Withdrawn only
 * while they change their review (review C4), after a confirm (#774). A single shows its status here for anyone who can't review.
 */
export function ReviewVerdict({ trackId }: { trackId: string }) {
  const r = useReview();
  const player = use(PlayerVersionContext);
  const t = r.tracks.find((x) => x.id === trackId);
  const currentId = t?.currentVersionId ?? null;
  // The reason must be a comment on the current version (#637), whatever is playing (`?v=`, the picker, A/B): put it
  // on screen first, then open its comment box once it has rendered.
  const { setCommentOnCurrent } = r;
  useEffect(() => {
    setCommentOnCurrent(() => {
      if (player && currentId && player.versionId !== currentId) {
        player.show(currentId);
        requestAnimationFrame(() => requestAnimationFrame(focusComposer));
      } else focusComposer();
    });
    return () => setCommentOnCurrent(null);
  }, [setCommentOnCurrent, player, currentId]);
  if (!t?.currentVersionId) return null;
  const row = r.status.get(t.id);
  const withdrawn = withdrawnLine(row, t.currentVersionId);
  const withdrawnLink = withdrawn && <WithdrawnLine withdrawn={withdrawn} href={`${r.recordHref}#track-${t.id}`} />;

  if (r.mode === "status") {
    // The sheet shows an album's status; a single has no sheet.
    if (!r.single) return null;
    return (
      <Row>
        <span className="flex flex-wrap items-center gap-1.5" aria-label="Status">
          <StatusCell status={trackStatus(row)} />
        </span>
        {withdrawnLink}
      </Row>
    );
  }

  const newMix = r.newMixes.find((m) => m.trackId === t.id);
  const heading = (
    <span className="text-sm font-medium">
      Your review of {t.title} <span className="font-mono font-normal text-subtle">v{t.currentVersionNumber}</span>
      {newMix && (
        <Tag tone="accent" className="ml-2">
          New mix
        </Tag>
      )}
    </span>
  );
  const mine = r.mine.has(t.id);
  const verdictOnRecord = row?.my_verdict && row.my_verdict_at ? { verdict: row.my_verdict, at: row.my_verdict_at } : null;

  if ((r.mode === "sent" || r.mode === "waiting") && verdictOnRecord) {
    return (
      <Row>
        {heading}
        <span className="flex flex-wrap items-center gap-2 text-xs text-subtle" data-testid="my-verdict">
          {verdictOnRecord.verdict === "approve" ? <Tag tone="success">Approved</Tag> : <Tag tone="danger">Changes requested</Tag>}
          <span>
            sent <LocalDate iso={verdictOnRecord.at} format="day" />
          </span>
          {/* While a new mix waits (#927) the bar leads to it, so changing what they sent starts here. */}
          {r.mode === "waiting" && (
            <Button variant="subtle-link" className="text-xs" onClick={() => r.setChanging(true)}>
              Change
            </Button>
          )}
        </span>
      </Row>
    );
  }

  if (mine) {
    return (
      <Row>
        {heading}
        <span className="flex flex-wrap items-center gap-2 text-xs text-subtle" data-testid="my-verdict">
          <Tag tone="success">Approved</Tag>
          <span>you</span>
          <WithdrawMine actionId={row!.my_approval_id!} title={t.title} versionNumber={t.currentVersionNumber} />
        </span>
      </Row>
    );
  }

  const picked = r.picks[t.id];
  const count = r.myComments[t.id] ?? 0;
  return (
    <Row>
      <span className="flex min-w-0 flex-col gap-0.5">
        {heading}
        <span className="text-xs text-subtle" data-testid="verdict-line">
          {newMix ? (
            <>
              {saidLine(newMix)}
              {newMix.replies > 0 && (
                <>
                  {" "}
                  <a href="#comments" className="text-foreground underline decoration-line-active underline-offset-4 hover:decoration-foreground">
                    {nameList(newMix.repliedBy)} replied
                  </a>
                </>
              )}
            </>
          ) : (
            "Approve it as it is, or ask for changes and say why in a comment."
          )}
        </span>
      </span>
      <VerdictToggle
        title={t.title}
        value={picked}
        onChange={(v) => {
          r.pick(t.id, v);
          if (v === "request_changes" && count === 0) r.commentOnCurrent();
        }}
      />
      {picked === "request_changes" && (
        <p
          id={`reason-${t.id}`}
          className={cx("basis-full text-sm", count === 0 && r.missing.has(t.id) ? "text-danger" : "text-subtle")}
          data-testid="verdict-reason"
        >
          {count > 0 ? (
            <>
              <span className="font-medium text-foreground">{commentsFromYou(count)}</span> on this mix {say(count)} what should change.
            </>
          ) : (
            REASON_BELOW
          )}
        </p>
      )}
      {withdrawnLink && <span className="basis-full">{withdrawnLink}</span>}
    </Row>
  );
}

// A plain block, not a named region: a track called "… comments" would otherwise clash with the Comments region.
function Row({ children }: { children: React.ReactNode }) {
  return (
    <div
      data-testid="verdict"
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-control bg-surface-sunken px-3 py-2.5"
    >
      {children}
    </div>
  );
}
