// What a returning client is told about (#927, client A in docs/specs/957-returning-client): the tracks with a new mix for
// them, and the studio's replies to their comments on the earlier ones. Shared by the link's landing and the review page.

import { nameList, type ReviewStatusRow } from "@/lib/review-rules";

/** One of the client's own comments or replies, with the studio's side of its thread. */
export type MyComment = {
  id: string;
  track_id: string;
  version_number: number;
  parent_id: string | null;
  resolved_at: string | null;
  replies: { author_name: string; author_is_studio: boolean; created_at: string }[];
};

export type NewMix = {
  trackId: string;
  title: string;
  /** What the client last said, and on which version: "You asked for changes on v1". */
  said: "approve" | "request_changes" | "withdrawn" | "commented";
  version: number;
  /** They have sent a review of an earlier version; false when they only commented. */
  reviewed: boolean;
  /** Their open comments on earlier versions that the studio has answered since their review, by id. */
  answered: string[];
  /** The studio's replies in those: how many, and whose. */
  replies: number;
  repliedBy: string[];
};

/**
 * The tracks with a new mix for this client, in track order (RG, 2026-12-24): they commented on or reviewed an earlier
 * version, and haven't reviewed the current one. Any comment of theirs counts, resolved or not. A withdrawn approval still
 * counts as a review of its version.
 */
export function newMixes(
  tracks: readonly { id: string; title: string }[],
  rows: readonly ReviewStatusRow[],
  comments: readonly MyComment[],
): NewMix[] {
  return tracks.flatMap((t) => {
    const row = rows.find((r) => r.track_id === t.id);
    const current = row?.current_version_number ?? null;
    if (!row || current === null) return [];
    const reviewed = row.my_last_version_number;
    if (reviewed === current) return [];
    const earlier = comments.filter((c) => c.track_id === t.id && c.version_number < current);
    const commented = earlier.length ? Math.max(...earlier.map((c) => c.version_number)) : null;
    if (reviewed === null && commented === null) return [];
    // The newest version they said something on; on the same one, the verdict is what they said.
    const verdictLeads = reviewed !== null && (commented === null || reviewed >= commented);
    const since = row.my_last_verdict_at;
    const threads = earlier.flatMap((c) => {
      if (c.parent_id !== null || c.resolved_at !== null) return [];
      const replies = c.replies.filter((r) => r.author_is_studio && (since === null || Date.parse(r.created_at) > Date.parse(since)));
      return replies.length ? [{ id: c.id, replies }] : [];
    });
    const replies = threads.flatMap((x) => x.replies);
    return [
      {
        trackId: t.id,
        title: t.title,
        said: verdictLeads ? row.my_last_verdict! : "commented",
        version: verdictLeads ? reviewed : commented!,
        reviewed: reviewed !== null,
        answered: threads.map((x) => x.id),
        replies: replies.length,
        repliedBy: [...new Set(replies.map((r) => r.author_name))],
      },
    ];
  });
}

/** Under the open track's verdict: what the client last said about an earlier version. */
export function saidLine(m: Pick<NewMix, "said" | "version">): string {
  const v = `v${m.version}`;
  if (m.said === "request_changes") return `You asked for changes on ${v}.`;
  if (m.said === "approve") return `You approved ${v}.`;
  if (m.said === "withdrawn") return `Your approval of ${v} was withdrawn.`;
  return `You commented on ${v}.`;
}

/** The landing's heading: one or two tracks by name, three or more as a count. */
export function landingHeading(mixes: readonly Pick<NewMix, "title">[]): string {
  if (mixes.length > 2) return `${mixes.length} tracks have new mixes`;
  return `${nameList(mixes.map((m) => m.title))} ${mixes.length === 1 ? "has a new mix" : "have new mixes"}`;
}

/** The bar's heading: "2 new mixes to review". */
export const waitingHeading = (n: number) => `${n} new ${n === 1 ? "mix" : "mixes"} to review`;

/**
 * The bar's line under it: the tracks that wait (two by name, then "and 2 more"), and, when the client has approved every
 * other track that has a mix, that they have (`others` and `approved` count those).
 */
export function waitingLine(mixes: readonly Pick<NewMix, "title">[], others: number, approved: number): string {
  const names = mixes.map((m) => m.title);
  const list = names.length > 2 ? `${names[0]}, ${names[1]} and ${names.length - 2} more` : nameList(names);
  if (others === 0 || approved < others) return list;
  return `${list} · you approved the other ${others === 1 ? "one" : others}`;
}
