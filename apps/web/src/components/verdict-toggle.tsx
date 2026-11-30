import "client-only";
import { cx } from "@/components/ui";
import type { Verdict } from "@/lib/review-rules";

function Check() {
  return (
    <svg aria-hidden="true" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  );
}

/**
 * Approve / Request changes for one track; pressing the picked one again clears it. The client's review sheet (#93)
 * and the studio's record dialog (#178) share it. `label` names the group ("Your review of Headlights").
 */
export function VerdictToggle({
  title,
  label,
  value,
  onChange,
}: {
  title: string;
  label?: string;
  value: Verdict | undefined;
  onChange: (v: Verdict | undefined) => void;
}) {
  const opt = (v: Verdict, text: string, on: string) => (
    <button
      type="button"
      aria-pressed={value === v}
      onClick={() => onChange(value === v ? undefined : v)}
      className={cx(
        // 32 px tall on a phone (#105), a finger's target; desktop keeps the compact row.
        "inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-[4px] px-2.5 py-[3px] text-xs font-medium leading-4 max-sm:py-2",
        value === v ? cx(on, "ring-1 ring-inset") : "text-subtle hover:text-foreground",
      )}
    >
      {v === "approve" && value === v && <Check />}
      {text}
    </button>
  );
  return (
    <span role="group" aria-label={label ?? `Your review of ${title}`} className="inline-flex gap-0.5 rounded-control bg-surface-sunken p-0.5 ring-1 ring-line-strong ring-inset">
      {opt("approve", "Approve", "bg-success-surface text-success ring-success-line")}
      {opt("request_changes", "Request changes", "bg-danger-surface text-danger-strong ring-danger-line")}
    </span>
  );
}
