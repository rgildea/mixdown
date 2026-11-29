"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { trackHref } from "@/lib/project-rules";
import { nameList, openComments } from "@/lib/review-rules";
import { COMMENT_COUNTS_EVENT, type CommentCounts } from "@/components/mix-review";

/**
 * A track's open comments on its current version (#292): the server's count, then the player's as comments are posted,
 * resolved or deleted on this page (which doesn't re-render, #72). Only for that version: another version's count never
 * replaces it.
 */
export function useOpenComments(songId: string, versionId: string | null, server: number): number {
  const [live, setLive] = useState<{ over: number; n: number } | null>(null);
  useEffect(() => {
    if (!versionId) return;
    const on = (e: Event) => {
      const d = (e as CustomEvent<CommentCounts>).detail;
      if (d.songId === songId) setLive({ over: server, n: d.open[versionId] ?? 0 });
    };
    window.addEventListener(COMMENT_COUNTS_EVENT, on);
    return () => window.removeEventListener(COMMENT_COUNTS_EVENT, on);
  }, [songId, versionId, server]);
  return live && live.over === server ? live.n : server;
}

/**
 * Open change requests on a track's current version (#292, studio mockup 4): who asked, and a link to the open
 * comments that say what should change (it selects the track and scrolls to its comments). With none open, the line
 * says so: the request stands until a new version or an approval, so ask the client.
 */
export function ChangeRequests({
  projectId,
  songId,
  versionId,
  versionNumber,
  requests,
  open: server,
}: {
  projectId: string;
  songId: string;
  versionId: string | null;
  versionNumber: number | null;
  requests: readonly { name: string; recorder?: string | null }[];
  /** Unresolved comments by anyone on the current version, as the server counted them. */
  open: number;
}) {
  const open = useOpenComments(songId, versionId, server);
  const names = nameList([...new Set(requests.map((r) => r.name))]);
  const recorders = [...new Set(requests.flatMap((r) => (r.recorder ? [r.recorder] : [])))];
  const on = versionNumber !== null ? ` on v${versionNumber}` : "";
  return (
    <p aria-label="Change requests" className="text-sm text-muted">
      {open > 0 ? (
        <>
          <span className="text-foreground">{names}</span> asked for changes in{" "}
          <Link
            href={`${trackHref(projectId, songId)}#comments`}
            className="text-accent-text underline decoration-accent-line underline-offset-4"
          >
            {openComments(open)}
          </Link>
          {on}.
        </>
      ) : (
        <>
          <span className="text-foreground">{names}</span> asked for changes{on}, and no comments are open. Ask what should
          change.
        </>
      )}
      {recorders.length > 0 && <span className="text-subtle"> Recorded by {nameList(recorders)}.</span>}
    </p>
  );
}
