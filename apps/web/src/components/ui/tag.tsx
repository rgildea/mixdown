import type { ComponentProps } from "react";
import { cx } from "./cx";

const tones = {
  neutral: "bg-surface-raised text-muted ring-line-strong",
  success: "bg-success-surface text-success ring-success-line",
  danger: "bg-danger-surface text-danger-strong ring-danger-line",
  accent: "bg-accent-surface text-accent-text ring-accent-line",
} as const;

export type TagTone = keyof typeof tones;

/** A small status label (Approved, Changes requested, In review; #93, from the #95 mockups). */
export function Tag({ tone = "neutral", className, ...props }: ComponentProps<"span"> & { tone?: TagTone }) {
  return (
    <span
      className={cx(
        "inline-flex h-5 items-center whitespace-nowrap rounded-control px-1.5 text-xs font-medium leading-4 ring-1 ring-inset",
        tones[tone],
        className,
      )}
      {...props}
    />
  );
}
