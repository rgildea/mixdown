import Link from "next/link";
import { Card, Tag } from "@/components/ui";
import type { StorageUsage } from "@/lib/storage-rules";

// Where a studio sees its storage (#573, ADR 0027 point 8, mockup A in docs/specs/573-storage-cap/): a Storage card on
// Profile, and a note on Projects only from 90% used. Members only: clients never see either. Server Components.

/** The thin amber meter. The amounts beside it are the accessible text; the meter repeats them for assistive tech. */
function Meter({ usage }: { usage: StorageUsage }) {
  return (
    <div
      role="meter"
      aria-label="Storage used"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(usage.percent)}
      aria-valuetext={`${usage.used} of ${usage.limit} used`}
      className="h-1.5 overflow-hidden rounded-[2px] bg-line"
    >
      <div className="h-full bg-primary" style={{ width: `${usage.percent}%` }} />
    </div>
  );
}

/** The Storage card on Profile (frames A1 to A3). */
export function StorageCard({ usage }: { usage: StorageUsage }) {
  return (
    <Card aria-label="Storage" id="storage" className="max-w-md scroll-mt-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-medium">Storage</h2>
        {usage.state === "full" ? <Tag tone="danger">Full</Tag> : usage.state === "near" ? <Tag tone="accent">Almost full</Tag> : null}
      </div>
      <div className="flex flex-col gap-1.5">
        <p className="flex justify-between gap-3 text-sm">
          <span>
            <span className="font-mono">{usage.used}</span> <span className="text-subtle">of {usage.limit} used</span>
          </span>
          <span className="font-mono text-subtle">{usage.left} left</span>
        </p>
        <Meter usage={usage} />
      </div>
      {usage.freeing && (
        <p className="text-xs text-subtle">
          {usage.freeing} from deleted files is still being cleared. It frees up in a few minutes.
        </p>
      )}
      {usage.held && (
        <p className="text-xs text-subtle">
          {usage.held} is held by uploads in progress or that didn&apos;t finish. An unfinished one frees up within a day.
        </p>
      )}
      <p className="text-xs text-subtle">
        Every file counts: mixes, playback and preview copies, and extra delivery files. When it&apos;s full, uploads stop
        until you delete older versions or extra files.
      </p>
    </Card>
  );
}

function WarnIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" className="mt-0.5 shrink-0 text-accent-text">
      <path d="M8 1.8l6.6 12H1.4z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M8 6.2v3.6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="8" cy="11.8" r=".85" fill="currentColor" />
    </svg>
  );
}

/** The note on Projects from 90% used (frame A4); nothing below that. */
export function StorageWarning({ usage }: { usage: StorageUsage }) {
  if (usage.state === "ok") return null;
  return (
    <p
      role="status"
      className="flex items-start gap-2 rounded-control bg-accent-surface px-2.5 py-2 text-sm text-muted ring-1 ring-inset ring-accent-line"
    >
      <WarnIcon />
      <span>
        Your studio has <span className="font-mono">{usage.left}</span> of its {usage.limit} left. Delete older versions or
        extra files to keep uploading.{" "}
        <Link
          href="/profile#storage"
          className="underline decoration-line-active underline-offset-4 hover:text-foreground"
        >
          Storage
        </Link>
      </span>
    </p>
  );
}
