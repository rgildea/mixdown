"use client";

import { useEffect, useState } from "react";
import { Alert } from "@/components/ui";
import { deletedMessage } from "@/lib/song-delete-rules";
import { DELETED_KEY } from "./[id]/delete-song";

// The song delete dialog (#25) leaves its outcome in sessionStorage and comes here. Read once per mount and removed,
// so a reload, Back or a later in-app visit doesn't show it again. Nothing about the song goes in the URL.
function take(): string | null {
  try {
    const raw = sessionStorage.getItem(DELETED_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(DELETED_KEY);
    const v = JSON.parse(raw) as { title?: unknown; storageFailed?: unknown } | null;
    return v && typeof v.title === "string" ? deletedMessage(v.title, v.storageFailed === true) : null;
  } catch {
    return null;
  }
}

/** "Deleted {title}." on the Songs page after a song delete. */
export function DeletedAlert() {
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    // Strict Mode runs this twice: the second run finds nothing and keeps the message.
    const m = take();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sessionStorage only exists after hydration.
    if (m) setMessage(m);
  }, []);
  return message ? <Alert tone="success">{message}</Alert> : null;
}
