import type { ReactNode } from "react";
import Link from "next/link";
import { LocalDate, RelativeDate } from "@/components/local-date";
import { StageTag } from "@/components/review-status";
import { namedTracks, type Stage, type Turn } from "@/lib/stage-rules";

const TURN = { studio: "Your turn:", client: "Client’s turn.", done: "Done." } as const;

/**
 * The line under a project's title (#229, mockup page A): its stage, whose turn it is, and the next step in one
 * sentence, with a link where the step is somewhere else. The buttons stay in the header; the amber one is the same step
 * (headerAction).
 */
export function StageLine({
  stage,
  turn,
  hasMix,
  album,
  changed,
  paymentRequired,
  link,
  releasedAt,
  deliveryHref,
}: {
  stage: Stage;
  turn: Turn;
  hasMix: boolean;
  album: boolean;
  /** The tracks with an open change request, in track order. */
  changed: { title: string; href: string }[];
  paymentRequired: boolean;
  /** The live link: when it was made, and last opened by a client (#727). */
  link: { created_at: string; openedAt: string | null } | null;
  releasedAt: string | null;
  deliveryHref: string;
}) {
  const text: Record<Stage, ReactNode> = {
    draft: hasMix ? "share it with your client." : "add a mix.",
    review: link && (link.openedAt ? <>Opened <RelativeDate iso={link.openedAt} midSentence />.</> : <>Not opened yet. Shared <RelativeDate iso={link.created_at} midSentence />.</>),
    changes: album ? <>upload {changed.length === 1 ? "a new mix" : "new mixes"} of <TrackNames tracks={changed} />.</> : "upload a new mix.",
    approved: paymentRequired ? "release the files. They stay locked until you mark it paid." : "release the files.",
    payment: (
      <>
        {turn === "studio" ? "your client says they’ve paid." : "Files unlock when you mark it paid."}{" "}
        <StepLink href={deliveryHref}>Mark as paid or withdraw</StepLink>
      </>
    ),
    delivered: (
      <>
        Files released {releasedAt && <LocalDate iso={releasedAt} format="day" />}. <StepLink href={deliveryHref}>View delivery</StepLink>
      </>
    ),
  };
  return (
    <p className="my-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-muted" data-testid="stage-line">
      <StageTag stage={stage} />
      <span>
        <span className="font-medium text-foreground">{TURN[turn]}</span> {text[stage]}
      </span>
    </p>
  );
}

/** "Low Tide", "Low Tide and Coda", "Low Tide, Coda, Salt and 2 more": each name opens its track. */
function TrackNames({ tracks }: { tracks: { title: string; href: string }[] }) {
  const { named, more } = namedTracks(tracks);
  return named.map((t, i) => (
    <span key={t.href}>
      {i > 0 && (i === named.length - 1 && more === 0 ? " and " : ", ")}
      <StepLink href={t.href}>{t.title}</StepLink>
      {i === named.length - 1 && more > 0 && ` and ${more} more`}
    </span>
  ));
}

function StepLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      // A one-line link with a taller hit area for phones (design system: touch targets).
      className="relative text-foreground underline decoration-line-active underline-offset-4 after:absolute after:inset-x-0 after:-inset-y-1.5 hover:decoration-foreground"
    >
      {children}
    </Link>
  );
}
