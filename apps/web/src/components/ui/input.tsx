"use client";

import { useImperativeHandle, useLayoutEffect, useRef, type ComponentProps } from "react";
import { cx } from "./cx";

/**
 * Text input. Read-only inputs sit in the sunken well with muted text. A `busy` input (its value is being saved or
 * checked) keeps its look and keyboard focus but ignores typing, and says it's busy to screen readers: never
 * `disabled` (the browser drops focus to the top of the page) or `readOnly` (it sinks) for that (#690). It works with
 * `value` and with `defaultValue` (#998).
 */
export function Input({
  ref,
  className,
  readOnly,
  busy = false,
  onChange,
  ...props
}: ComponentProps<"input"> & { busy?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => input.current!);
  // Puts the text back after each change. Cancelling `beforeinput` isn't enough: a keyboard that composes words, as
  // Android's do, can't be cancelled. After every render, as the app may set a new value while it's busy.
  useLayoutEffect(() => {
    const el = input.current;
    if (!busy || !el) return;
    const { value } = el;
    const putBack = () => {
      el.value = value;
    };
    el.addEventListener("input", putBack);
    return () => el.removeEventListener("input", putBack);
  });
  return (
    <input
      ref={input}
      readOnly={readOnly}
      aria-busy={busy || undefined}
      // A no-op, not undefined: React warns about `value` with no onChange.
      onChange={busy ? () => {} : onChange}
      className={cx(
        "h-control rounded-control border border-line-active px-3 placeholder:text-subtle",
        "hover:border-subtle focus-visible:border-focus-ring focus-visible:outline-offset-0",
        // Either/or, never both: cx() doesn't merge classes, so two utilities for one property would
        // be decided by Tailwind's CSS order, not by the order here.
        readOnly ? "bg-surface-sunken text-muted" : "bg-surface text-foreground",
        className,
      )}
      {...props}
    />
  );
}
