import "client-only";

import { useEffect, useRef, type ReactNode } from "react";
import { BusyBar, cx, type BusyCount } from "@/components/ui";

/** The step heavy work is on: the line that names it, a count when it has one, and a quiet detail at the line's end. */
export type BusyStep = { label: string; count?: BusyCount; detail?: string };

/**
 * An action row that turns into the busy block (#812, frames A1, A2 and A4 of #770) while `step` is set: a moving bar and
 * a line naming the step, in the buttons' place. For heavy work: more than one request, a page change after the request,
 * or a server job. Keep `step` set until the next page has painted. The line is a live region that stays mounted, so each
 * step is read once; a count that moves within a step isn't. `size` is the buttons', so the row keeps its height.
 */
export function BusyActions({ step, size = "sm", className, children }: { step: BusyStep | null; size?: "sm" | "lg"; className?: string; children?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const busy = step !== null;
  // The dialog may be scrolled elsewhere (Enter in a field, a phone's sheet).
  useEffect(() => {
    if (busy) ref.current?.scrollIntoView({ block: "nearest" });
  }, [busy]);
  const detail = step?.count ? `${step.count.n} of ${step.count.of}` : step?.detail;
  return (
    <div ref={ref} data-testid={busy ? "busy-block" : undefined} className={cx("flex flex-col justify-center gap-2", busy && (size === "lg" ? "min-h-control-lg" : "min-h-control"), className)}>
      {step && <BusyBar label={step.label} count={step.count} />}
      <div className={step ? "flex items-baseline justify-between gap-3 text-sm" : "sr-only"}>
        <p role="status" className="min-w-0 text-muted wrap-anywhere">
          {step?.label}
        </p>
        {detail && <span className="shrink-0 text-xs text-subtle">{detail}</span>}
      </div>
      {!step && children}
    </div>
  );
}
