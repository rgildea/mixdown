"use client";

import { useEffect } from "react";

/**
 * Tells the studio the review page opened (#727, ADR 0033 point 1), once the page shows in a browser: the server also
 * renders pages nobody looks at. A failed call changes nothing for the client, and the server logs its own errors.
 */
export function RecordOpen({ projectId }: { projectId: string }) {
  useEffect(() => {
    fetch(`/api/review/${projectId}/opened`, { method: "POST", keepalive: true }).catch((e: unknown) => {
      console.warn("The studio wasn't told this page opened:", e);
    });
  }, [projectId]);
  return null;
}
