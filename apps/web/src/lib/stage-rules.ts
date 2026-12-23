// A project's stage and whose turn it is (#229; design: docs/specs/920-whose-turn/): one rule for the Projects list and
// the project page. Derived on every read, never stored (ADR 0020).

export type Stage = "draft" | "review" | "changes" | "approved" | "payment" | "delivered";
/** Who has the next step: the studio ("Your turn"), its client, or nobody once the files are delivered. */
export type Turn = "studio" | "client" | "done";

export type StageFacts = {
  /** Tracks with a mix; the others don't count. */
  reviewable: number;
  /** Those whose current version is approved. "Approved wins" (ADR 0020): one with a request beside it counts here. */
  approved: number;
  /** Those whose current version has an open change request and no approval. */
  changes: number;
  /** A review link that is neither revoked nor closed: the client can get in. */
  linkLive: boolean;
  /** The active delivery, or null. `claimed`: the client says they've paid (#728). */
  delivery: { awaitingPayment: boolean; claimed: boolean } | null;
};

/**
 * The stage and its turn. Released files come first, then every track approved; with neither, a project the client can't
 * open is a Draft, whatever was said before. A comment alone never moves the turn: a sent review does.
 */
export function projectStage(p: StageFacts): { stage: Stage; turn: Turn } {
  if (p.delivery?.awaitingPayment) return { stage: "payment", turn: p.delivery.claimed ? "studio" : "client" };
  if (p.delivery) return { stage: "delivered", turn: "done" };
  if (p.reviewable > 0 && p.approved === p.reviewable) return { stage: "approved", turn: "studio" };
  if (p.reviewable === 0 || !p.linkLive) return { stage: "draft", turn: "studio" };
  if (p.changes > 0) return { stage: "changes", turn: "studio" };
  return { stage: "review", turn: "client" };
}

export const STAGE_LABEL: Record<Stage, string> = {
  draft: "Draft",
  review: "In review",
  changes: "Changes requested",
  approved: "Approved",
  payment: "Waiting for payment",
  delivered: "Delivered",
};

/** The Projects list's groups, in order. */
export const TURN_GROUPS: readonly { turn: Turn; label: string }[] = [
  { turn: "studio", label: "Your turn" },
  { turn: "client", label: "Client’s turn" },
  { turn: "done", label: "Delivered" },
];

/** The projects under each group's heading, in the order given; a group with none is left out. */
export function groupByTurn<T extends { turn: Turn }>(projects: readonly T[]): { turn: Turn; label: string; projects: T[] }[] {
  return TURN_GROUPS.map((g) => ({ ...g, projects: projects.filter((p) => p.turn === g.turn) })).filter((g) => g.projects.length > 0);
}

/**
 * The words under a stage on the Projects list: the studio's next step, or what an unpaid delivery waits for. Null in
 * review, where the row says whether the client has opened the link, and once delivered.
 */
export function rowNextStep(p: { stage: Stage; turn: Turn; reviewable: number; changes: number; paymentRequired: boolean }): string | null {
  switch (p.stage) {
    case "draft":
      return p.reviewable === 0 ? "Next: add a mix" : "Next: share it with your client";
    case "changes":
      return p.changes === 1 ? "Next: a new mix for 1 track" : `Next: new mixes for ${p.changes} tracks`;
    case "approved":
      return p.paymentRequired ? "Next: release the files, locked until paid" : "Next: release the files";
    case "payment":
      return p.turn === "studio" ? "Next: check the payment · client says they’ve paid" : "Files unlock when you mark it paid";
    case "review":
    case "delivered":
      return null;
  }
}

/** "2 of 4 approved" while some tracks are approved and some aren't; null when the stage already says it, or none is. */
export function partlyApproved(p: { reviewable: number; approved: number }): string | null {
  return p.approved > 0 && p.approved < p.reviewable ? `${p.approved} of ${p.reviewable} approved` : null;
}

const NAMED_MAX = 3;
/** The tracks named in "upload new mixes of …": the first three, and how many more there are. */
export function namedTracks<T>(tracks: readonly T[]): { named: T[]; more: number } {
  return { named: tracks.slice(0, NAMED_MAX), more: Math.max(0, tracks.length - NAMED_MAX) };
}
