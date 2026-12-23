import Link from "next/link";
import type { ComponentProps } from "react";
import { cx } from "./cx";

export type ButtonVariant = "primary" | "secondary" | "danger" | "ghost" | "link" | "subtle-link" | "danger-link";
export type ButtonSize = "sm" | "md" | "lg" | "xl";

const base =
  "inline-flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap transition-colors duration-[120ms] disabled:cursor-default disabled:opacity-50 aria-disabled:cursor-default aria-disabled:opacity-50";

// `primary` is the one amber action per view. `secondary` (the default) is most buttons; `danger` confirms a
// destructive action; `ghost` is for toolbars.
const variants: Record<ButtonVariant, string> = {
  primary: "rounded-control bg-primary text-on-primary hover:bg-primary-hover",
  secondary:
    "rounded-control bg-surface text-foreground ring-1 ring-line-strong ring-inset hover:bg-surface-raised hover:ring-line-active",
  // Confirms a destructive action (delete a comment #122, delete a track #25): tinted, never a solid red block.
  danger:
    "rounded-control bg-danger-surface text-danger-strong ring-1 ring-danger-line ring-inset hover:ring-danger",
  ghost: "rounded-control text-muted hover:bg-surface-raised hover:text-foreground",
  link: "text-muted underline decoration-line-active underline-offset-4 hover:text-foreground",
  // The quieter link for a row of actions under each item (comment actions, #121).
  "subtle-link": "text-subtle underline decoration-line-active underline-offset-4 hover:text-foreground",
  "danger-link": "text-danger underline underline-offset-4",
};

// Sizes apply to filled variants; link variants take the surrounding text size (`sm` sets text-sm).
const sizes: Record<ButtonSize, string> = {
  sm: "h-control px-4 text-sm",
  md: "h-control px-4",
  lg: "h-control-lg px-6",
  xl: "h-control-xl px-8 text-[17px]", // the home page only (#846)
};

/** Class names for a button-styled element; use when the element isn't a <button> or <Link>. */
export function buttonClasses({
  variant = "secondary",
  size = "sm",
  className,
}: { variant?: ButtonVariant; size?: ButtonSize; className?: string } = {}) {
  const isLink = variant === "link" || variant === "subtle-link" || variant === "danger-link";
  // One weight per button, chosen here: two weight utilities would be decided by Tailwind's CSS order.
  const sizing = isLink
    ? size === "sm" && "text-sm"
    : cx(sizes[size], size === "lg" || size === "xl" ? "font-semibold" : "font-medium");
  return cx(base, variants[variant], sizing, className);
}

type StyleProps = { variant?: ButtonVariant; size?: ButtonSize };

/**
 * A <button>. Defaults to type="button" so it never submits a form by accident. A `busy` button (the action it started
 * is running) looks disabled and ignores clicks, a form's Enter key too, but keeps keyboard focus: never `disabled` for
 * that, as the browser drops focus to the top of the page (#759).
 */
export function Button({
  variant,
  size,
  className,
  type = "button",
  busy = false,
  onClick,
  ...props
}: ComponentProps<"button"> & StyleProps & { busy?: boolean }) {
  return (
    <button
      type={type}
      aria-disabled={busy || undefined}
      // preventDefault stops a submit button's form: Enter in a field clicks it too.
      onClick={busy ? (e) => e.preventDefault() : onClick}
      className={buttonClasses({ variant, size, className })}
      {...props}
    />
  );
}

/** A Next.js <Link> that looks like a button (or a link variant). */
export function ButtonLink({ variant, size, className, ...props }: ComponentProps<typeof Link> & StyleProps) {
  return <Link className={buttonClasses({ variant, size, className })} {...props} />;
}
