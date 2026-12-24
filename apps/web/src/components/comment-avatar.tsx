import "client-only";
import { cx } from "@/components/ui";
import type { Avatar } from "@/lib/avatar-rules";

// Whole class names, so Tailwind finds them. Index 0 is `Avatar.color` 1.
const BG = ["bg-avatar-1", "bg-avatar-2", "bg-avatar-3", "bg-avatar-4", "bg-avatar-5", "bg-avatar-6"];
const FILL = ["fill-avatar-1", "fill-avatar-2", "fill-avatar-3", "fill-avatar-4", "fill-avatar-5", "fill-avatar-6"];

/** An avatar's colour as a background (a range's bar on the rail) or an SVG fill (its pin). */
export const avatarBg = (a: Avatar) => BG[a.color - 1];
export const avatarFill = (a: Avatar) => FILL[a.color - 1];

/**
 * A commenter's letters in a circle of their colour (#741), before their name in the comment list. The name beside it
 * says the same, so it's hidden from screen readers. 18 px: inside the row's text line, so no row grows.
 */
export function CommentAvatar({ avatar }: { avatar: Avatar }) {
  return (
    <span
      aria-hidden="true"
      data-testid="comment-avatar"
      data-color={avatar.color}
      className={cx(
        "inline-flex size-[18px] shrink-0 items-center justify-center self-center rounded-full font-semibold leading-none text-on-avatar select-none",
        [...avatar.letters].length > 1 ? "text-[8px]" : "text-[11px]",
        avatarBg(avatar),
      )}
    >
      {avatar.letters}
    </span>
  );
}
