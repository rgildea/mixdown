import type { ComponentProps } from "react";
import { cx } from "./cx";

// `busy` ignores typing by not passing the change on, which only stops a controlled input: so it needs `value`.
type InputProps = ComponentProps<"input"> &
  ({ busy?: false } | { busy: boolean; value: NonNullable<ComponentProps<"input">["value"]> });

/**
 * Text input. Read-only inputs sit in the sunken well with muted text. A `busy` input (its value is being saved or
 * checked) keeps its look and keyboard focus but ignores typing, and says it's busy to screen readers: never
 * `disabled` (the browser drops focus to the top of the page) or `readOnly` (it sinks) for that (#690).
 */
export function Input({
  className,
  readOnly,
  busy = false,
  onChange,
  ...props
}: InputProps) {
  return (
    <input
      readOnly={readOnly}
      aria-busy={busy || undefined}
      // A no-op, not undefined: React warns about a controlled input with no onChange.
      onChange={busy ? () => {} : onChange}
      className={cx(
        "h-control rounded-control border border-line-strong px-3 placeholder:text-faint",
        "hover:border-line-active focus-visible:border-focus-ring focus-visible:outline-offset-0",
        // Either/or, never both: cx() doesn't merge classes, so two utilities for one property would
        // be decided by Tailwind's CSS order, not by the order here.
        readOnly ? "bg-surface-sunken text-muted" : "bg-surface text-foreground",
        className,
      )}
      {...props}
    />
  );
}
