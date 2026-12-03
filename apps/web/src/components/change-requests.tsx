"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { trackHref } from "@/lib/project-rules";
import { nameList, openComments } from "@/lib/review-rules";
import { CURRENT_VERSION_EVENT, type CurrentVersionChange } from "@/components/mix-review";

/**
 * A track's current version id: the server's, until Make current (#90) changes it in the player, which doesn't re-render
 * the page. Fresh server data (a different `server` id) wins again.
 */
export function useLiveCurrentVersion(songId: string, server: string | null): string | null {
  const [made, setMade] = useState<{ over: string | null; id: string } | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<CurrentVersionChange>).detail;
      if (d.songId === songId) setMade({ over: server, id: d.versionId });
    };
    window.addEventListener(CURRENT_VERSION_EVENT, on);
    return () => window.removeEventListener(CURRENT_VERSION_EVENT, on);
  }, [songId, server]);
  return made && made.over === server ? made.id : server;
}

/**
 * A track's open comments on its current version (#292), as the server counted them: each comment change refreshes the
 * page (ADR 0022), and so does Make current. `open` is null while a version made current here is waiting for that
 * refresh.
 */
export function useOpenComments(
  songId: string,
  serverVersionId: string | null,
  server: number,
): { versionId: string | null; open: number | null } {
  const versionId = useLiveCurrentVersion(songId, serverVersionId);
  return { versionId, open: versionId && versionId === serverVersionId ? server : null };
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
  const live = useOpenComments(songId, versionId, server);
  const names = nameList([...new Set(requests.map((r) => r.name))]);
  const recorders = [...new Set(requests.flatMap((r) => (r.recorder ? [r.recorder] : [])))];
  const on = versionNumber !== null ? ` on v${versionNumber}` : "";
  // The requests are on the server's current version: none to show while another version is made current here.
  if (live.versionId !== versionId) return null;
  const open = live.open ?? server;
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
