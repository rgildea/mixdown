import type { ReactNode, Ref } from "react";
import { cx } from "./cx";

const tones = {
  danger: { className: "bg-danger-surface text-danger-strong", role: "alert" },
  success: { className: "bg-success-surface text-success", role: "status" },
} as const;

/**
 * A boxed message for a page-level outcome (a failed sign-in link, a sent email). When it replaces the control that
 * had focus, give it `tabIndex={-1}` and focus it through `ref`, so keyboard and screen reader users land on it.
 */
export function Alert({
  tone,
  children,
  ref,
  tabIndex,
}: {
  tone: keyof typeof tones;
  children: ReactNode;
  ref?: Ref<HTMLParagraphElement>;
  tabIndex?: -1;
}) {
  const t = tones[tone];
  return (
    <p ref={ref} tabIndex={tabIndex} className={cx("rounded-control px-4 py-3 text-sm", t.className)} role={t.role}>
      {children}
    </p>
  );
}
