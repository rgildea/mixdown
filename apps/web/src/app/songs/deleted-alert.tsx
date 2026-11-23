"use client";

import { useSyncExternalStore } from "react";
import { Alert } from "@/components/ui";
import { deletedMessage } from "@/lib/song-delete-rules";
import { DELETED_KEY } from "./[id]/delete-song";

// The song delete dialog (#25) leaves its outcome in sessionStorage and comes here. Read once and removed, so a
// reload or Back doesn't show it again. Nothing about the song goes in the URL.
let taken: string | null | undefined;
function take(): string | null {
  if (taken !== undefined) return taken;
  try {
    const raw = sessionStorage.getItem(DELETED_KEY);
    sessionStorage.removeItem(DELETED_KEY);
    const v = raw ? (JSON.parse(raw) as { title?: unknown; storageFailed?: unknown }) : null;
    taken = v && typeof v.title === "string" ? deletedMessage(v.title, v.storageFailed === true) : null;
  } catch {
    taken = null;
  }
  return taken;
}
const noSubscribe = () => () => {};

/** "Deleted {title}." on the Songs page after a song delete. */
export function DeletedAlert() {
  const message = useSyncExternalStore(noSubscribe, take, () => null);
  return message ? <Alert tone="success">{message}</Alert> : null;
}
