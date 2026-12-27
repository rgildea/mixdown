"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { cx } from "@/components/ui";

/**
 * The "5 comments ↓" link above the player in one column (#471): below `xl` the Comments card is far down the page, under
 * the player and the sheet, so the line above the player ends with a link to it. In two panes the card is beside the
 * player, so the link hides.
 *
 * The count is the Comments card's This version count: the player's version, resolved comments included. The player
 * (VersionReview) reports it as the listener switches versions or a comment is posted; until then the server's count for
 * the version the page opened on.
 */
const CountContext = createContext<{ count: number; replies: number; setCount: (n: number) => void } | null>(null);

export function CommentCountProvider({
  initial,
  versionId,
  replies = 0,
  children,
}: {
  initial: number;
  /** The version the page opened on: another one (a new track or `?v=`) takes the server's count again. */
  versionId: string | null;
  /** The studio's replies to a returning client's earlier comments (#927), which the card shows above this version's. */
  replies?: number;
  children: React.ReactNode;
}) {
  const [count, setCount] = useState(initial);
  // Moving to another track keeps this provider (and its state), so the server's count for it is taken during render,
  // not after the player's effect: the link never shows the previous track's count (Claude review low, PR #520).
  const [opened, setOpened] = useState(versionId);
  if (opened !== versionId) {
    setOpened(versionId);
    setCount(initial);
  }
  return <CountContext value={{ count, replies, setCount }}>{children}</CountContext>;
}

/** The player's This version count, for the link. Does nothing outside a CommentCountProvider. */
export function useReportCommentCount(count: number) {
  const setCount = useContext(CountContext)?.setCount;
  // After every render: a refresh that changes the server's version (Make current) resets the count, while the player may
  // stay on the version picked in it (#878).
  useEffect(() => {
    setCount?.(count);
  });
}

/**
 * "N comments ↓", or "No comments yet" (not a link) when the version has none; with none but a reply to the client's
 * comment on an earlier version, "1 reply ↓" (#927). `separator` puts a " · " before it, hidden
 * with it in two panes.
 */
export function CommentsLink({ separator = false, className }: { separator?: boolean; className?: string }) {
  const ctx = useContext(CountContext);
  if (!ctx) return null;
  const { count, replies } = ctx;
  return (
    <span className={cx("xl:hidden", className)} data-testid="comments-link">
      {separator && " · "}
      {count === 0 && replies === 0 ? (
        "No comments yet"
      ) : (
        <a href="#comments" className="whitespace-nowrap text-accent-text underline decoration-accent-line underline-offset-4 hover:decoration-accent-text">
          {count > 0 ? (count === 1 ? "1 comment" : `${count} comments`) : replies === 1 ? "1 reply" : `${replies} replies`}
          <span aria-hidden="true"> ↓</span>
        </a>
      )}
    </span>
  );
}
