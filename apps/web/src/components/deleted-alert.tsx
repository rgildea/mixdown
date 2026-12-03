"use client";

import { useEffect, useState } from "react";
import { Alert } from "@/components/ui";
import { DELETED_KEY, deletedMessage } from "@/lib/track-delete-rules";

// The track and project delete dialogs (#25, #199) leave their outcome in sessionStorage and come here. Read once per mount and removed,
// so a reload, Back or a later in-app visit doesn't show it again. Nothing about what was deleted goes in the URL.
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

/** "Deleted {title}." on the page a delete lands on: the project page after a track, Projects after a project. */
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
