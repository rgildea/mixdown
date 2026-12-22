"use client";

import { useSyncExternalStore } from "react";
import type { TrackInfo } from "@/components/playback-deck";

/**
 * The version picked in the player, on the track on screen (#878). The server doesn't know it: Next.js isn't told about
 * `?v=N` (`writeVersionParam` in version-review.tsx), so a page refresh renders the version the page was opened on. Kept
 * here, above the player, because deleting the newest version re-mounts the player (its key).
 */
type PickedVersion = TrackInfo & {
  /** The URL's `track` when it was picked; null on a page opened without one. */
  trackParam: string | null;
};

let picked: PickedVersion | null = null;
const listeners = new Set<() => void>();

export const getPickedVersion = () => picked;

/** Null forgets it: another track is on screen, or an upload opens its track on the new version. */
export function setPickedVersion(p: PickedVersion | null) {
  picked = p;
  for (const l of listeners) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => void listeners.delete(l);
}

export const usePickedVersion = () => useSyncExternalStore(subscribe, getPickedVersion, () => null);
