"use client";

import { useEffect, useState } from "react";
import { trackNumber } from "@/lib/project-rules";

/**
 * Fired on `window` when the studio's track list saves a new order (#288). Reordering no longer refreshes the page (that
 * stopped playback), so the parts of the page outside the list (the track heading's number, "Track N of M", Record
 * client review) follow this instead.
 */
export const TRACK_ORDER_EVENT = "mixdown:track-order";
export type TrackOrderChange = { projectId: string; ids: string[] };

export function announceTrackOrder(change: TrackOrderChange) {
  window.dispatchEvent(new CustomEvent<TrackOrderChange>(TRACK_ORDER_EVENT, { detail: change }));
}

/** The project's track ids in their saved order: the server's, then each saved reorder until the server sends another. */
export function useTrackOrder(projectId: string, serverIds: readonly string[]): readonly string[] {
  const serverKey = serverIds.join(",");
  const [local, setLocal] = useState<{ over: string; ids: string[] } | null>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const { detail } = e as CustomEvent<TrackOrderChange>;
      if (detail.projectId === projectId) setLocal({ over: serverKey, ids: detail.ids });
    };
    window.addEventListener(TRACK_ORDER_EVENT, on);
    return () => window.removeEventListener(TRACK_ORDER_EVENT, on);
  }, [projectId, serverKey]);
  return local && local.over === serverKey ? local.ids : serverIds;
}

/** The open track's place in the heading: its number ("02") or "Track 2 of 3", kept up to date across reorders. */
export function TrackPlace({
  projectId,
  trackIds,
  songId,
  format,
  className,
}: {
  projectId: string;
  trackIds: string[];
  songId: string;
  format: "number" | "of";
  className?: string;
}) {
  const ids = useTrackOrder(projectId, trackIds);
  const i = Math.max(0, ids.indexOf(songId));
  return <span className={className}>{format === "number" ? trackNumber(i) : `Track ${i + 1} of ${ids.length}`}</span>;
}
