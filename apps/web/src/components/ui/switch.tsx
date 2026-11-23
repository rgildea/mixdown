import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cx } from "./cx";

/**
 * An on/off switch (#91): a `role="switch"` button, so Space/Enter toggle it and screen readers say "on"/"off".
 * The track is `surface-sunken` with a `line-strong` ring when off; amber tint (`accent-surface`, `accent-line`
 * ring, `accent-text` knob) when on, like the Current tag: a state, not a primary action.
 */
export function Switch({
  checked,
  onCheckedChange,
  children,
  className,
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "role"> & {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onCheckedChange(!checked)}
      className={cx(
        "inline-flex cursor-pointer items-center gap-2 rounded-control text-sm whitespace-nowrap",
        className,
      )}
      {...rest}
    >
      <span
        aria-hidden="true"
        className={cx(
          "relative h-[18px] w-[30px] shrink-0 rounded-full ring-1 ring-inset transition-colors duration-[120ms]",
          checked ? "bg-accent-surface ring-accent-line" : "bg-surface-sunken ring-line-strong",
        )}
      >
        <span
          className={cx(
            "absolute top-[3px] size-3 rounded-full transition-[left] duration-[120ms]",
            checked ? "left-[15px] bg-accent-text" : "left-[3px] bg-subtle",
          )}
        />
      </span>
      {children}
    </button>
  );
}
