"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Button, ErrorText } from "@/components/ui";
import { retryPreview } from "@/app/version-actions";
import { PREVIEW_TEXT, REFRESH_FOR_MS } from "@/lib/audio-job-rules";

// A track's client preview line on the project page (ADR 0026 point 9, #455): while the server makes a version's
// preview, "v4 · Making a 192 kbps preview for clients…" (no percentage, nothing to keep open); when its job gave up,
// "v4 · No client preview yet" and Try again; a version over the 3-hour limit, "v4 · No client preview: longer than 3
// hours", with no Try again (ADR 0026, point 8). Nothing once the preview exists. The original plays meanwhile. Only on a
// project set to Preview (#847).

export type PreviewNoticeProps = {
  making: number[];
  gaveUp: { versionId: string; version: number }[];
  tooLong?: number[];
};

const versions = (ns: number[]) => ns.map((n) => `v${n}`).join(", ");

export function PreviewNotice({ making, gaveUp, tooLong = [] }: PreviewNoticeProps) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (making.length === 0 && gaveUp.length === 0 && tooLong.length === 0) return null;

  function retry(versionId: string) {
    start(async () => {
      setError(null);
      try {
        const r = await retryPreview({ versionId });
        if (!r.ok) setError(r.error);
      } catch {
        setError("Couldn't reach the server. Try again.");
      }
    });
  }

  return (
    <div className="flex flex-col gap-1 text-sm text-muted" data-testid="preview-notice">
      {making.length > 0 && (
        <p className="border-l-2 border-line-active pl-3">
          <span className="font-mono">{versions(making)}</span> · {PREVIEW_TEXT.making}
        </p>
      )}
      {gaveUp.map((g) => (
        <p key={g.versionId} className="flex flex-wrap items-center gap-x-2 border-l-2 border-accent-line pl-3">
          <span>
            <span className="font-mono">v{g.version}</span> · {PREVIEW_TEXT.gaveUp}
          </span>
          <Button variant="subtle-link" onClick={() => retry(g.versionId)} disabled={pending}>
            {PREVIEW_TEXT.retry}
          </Button>
        </p>
      ))}
      {tooLong.length > 0 && (
        <p className="border-l-2 border-line pl-3">
          <span className="font-mono">{versions(tooLong)}</span> · {PREVIEW_TEXT.tooLong}
        </p>
      )}
      {error && <ErrorText>{error}</ErrorText>}
    </div>
  );
}

/**
 * Refreshes the page while a preview is open (`everyMs` from refreshEveryMs), so its line changes when it's ready or
 * gives up (ADR 0022). Stops REFRESH_FOR_MS (20 minutes) after it starts or its pace last changed; a reload starts it
 * again.
 */
export function PreviewRefresh({ everyMs }: { everyMs: number }) {
  const router = useRouter();
  useEffect(() => {
    const started = Date.now();
    const id = setInterval(() => {
      if (Date.now() - started > REFRESH_FOR_MS) return clearInterval(id);
      if (document.visibilityState === "visible") router.refresh();
    }, everyMs);
    return () => clearInterval(id);
  }, [router, everyMs]);
  return null;
}
