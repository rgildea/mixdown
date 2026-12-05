"use client";

import Link from "next/link";
import { useState, useSyncExternalStore, useTransition } from "react";
import { Button, ErrorText } from "@/components/ui";
import { markDeliveryRender } from "@/app/delivery-actions";

// The two delivery lines under a track on the project page (#103, mockup B): the question after a new version of an
// approved track uploads, and "vN is newer than delivered vM".

const DISMISSED_KEY = "mixdown.render-question.dismissed";
const DISMISS_EVENT = "mixdown:render-question";

function dismissed(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(DISMISS_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(DISMISS_EVENT, onChange);
  };
}

/**
 * "J.M. approved v2, and v3 just uploaded. Is v3 the file to deliver in v2's place (a re-render, new tags), or a new mix
 * for review?" Deliver v3 instead marks it (mark_delivery_render) and gives "current" back to v2; New mix for review
 * changes nothing and hides the question for that version in this browser.
 */
export function RenderQuestion({
  versionId,
  forVersionId,
  version,
  forVersion,
  approvedBy,
}: {
  versionId: string;
  forVersionId: string;
  version: number;
  forVersion: number;
  approvedBy: string | null;
}) {
  const hidden = useSyncExternalStore(
    subscribe,
    () => dismissed().includes(versionId),
    () => false,
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (hidden) return null;

  function dismiss() {
    try {
      localStorage.setItem(DISMISSED_KEY, JSON.stringify([...dismissed(), versionId].slice(-200)));
    } catch {
      // Private mode: the question comes back on the next load, which is harmless.
    }
    window.dispatchEvent(new Event(DISMISS_EVENT));
  }

  function deliverInstead() {
    start(async () => {
      setError(null);
      try {
        const r = await markDeliveryRender({ versionId, forVersionId });
        if (!r.ok) setError(r.error);
      } catch {
        setError("Couldn't reach the server. Try again.");
      }
    });
  }

  return (
    <div className="flex flex-col gap-2 rounded-control border border-accent-line bg-accent-surface px-3 py-2.5 text-sm" data-testid="render-question">
      <p>
        <span aria-hidden="true" className="mr-2 text-accent-text">
          ⚠
        </span>
        {approvedBy ? `${approvedBy} approved v${forVersion}` : `v${forVersion} is approved`}, and v{version} just uploaded.
        Is v{version} the file to deliver in v{forVersion}&apos;s place (a re-render, new tags), or a new mix for review?
      </p>
      {error && <ErrorText>{error}</ErrorText>}
      <div className="flex flex-wrap items-center justify-end gap-3">
        <Button variant="subtle-link" onClick={dismiss} disabled={pending}>
          New mix for review
        </Button>
        <Button onClick={deliverInstead} disabled={pending}>
          {pending ? "Saving…" : `Deliver v${version} instead of v${forVersion}`}
        </Button>
      </div>
    </div>
  );
}

/** "v3 is newer than delivered v2. Release again to send it." */
export function NewerThanDelivered({ projectId, newer, delivered }: { projectId: string; newer: number; delivered: number }) {
  return (
    <p className="border-l-2 border-accent-line pl-3 text-sm text-muted" data-testid="newer-than-delivered">
      v{newer} is newer than delivered v{delivered}.{" "}
      <Link href={`/projects/${projectId}/delivery?again`} className="underline decoration-line-active underline-offset-4 hover:text-foreground">
        Release again
      </Link>{" "}
      to send it.
    </p>
  );
}
