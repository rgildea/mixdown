"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

// Opens a track's Manage versions dialog (#138) from the track's ⋯ menu or the player's version picker (ADR 0022, #395).
// The dialogs sit on the project page outside the player and the sheet, which remount when the newest version is
// deleted; each registers its opener here by track id.

type Openers = Map<string, () => void>;
const Context = createContext<Openers | null>(null);

/** The studio's project page: its Manage versions dialogs can be opened from anywhere inside. */
export function ManageVersionsProvider({ children }: { children: ReactNode }) {
  const [openers] = useState<Openers>(() => new Map());
  return <Context value={openers}>{children}</Context>;
}

/** `openManageVersions(trackId)`, or null outside the studio's project page (the client's page has no dialog). */
export function useOpenManageVersions(): ((trackId: string) => void) | null {
  const openers = useContext(Context);
  return openers && ((trackId: string) => openers.get(trackId)?.());
}

/** Registers a track's dialog, so `openManageVersions(trackId)` opens it. */
export function useManageVersionsOpener(trackId: string, open: () => void) {
  const openers = useContext(Context);
  useEffect(() => {
    if (!openers) return;
    openers.set(trackId, open);
    return () => {
      if (openers.get(trackId) === open) openers.delete(trackId);
    };
  }, [openers, trackId, open]);
}
