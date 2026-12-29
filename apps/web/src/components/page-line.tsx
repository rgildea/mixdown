"use client";

import { useEffect, useOptimistic } from "react";

let show: (() => void) | null = null;

/**
 * Next calls this as a page change starts, inside its transition (`onRouterTransitionStart`, instrumentation-client.ts).
 * A `replace` shows no line: it's either the app moving itself (play-on following the album, #432, mustn't move anything
 * while someone listens) or the end of a dialog's action (delete, release), whose busy block (#812) covers the wait.
 */
export function pageChangeStarted(type: "push" | "replace" | "traverse") {
  if (type !== "replace") show?.();
}

/**
 * Shows the line for a `replace` that a person is waiting on: a dialog that opens once the server has sent what it shows
 * (#615). Call it inside the transition that navigates.
 */
export const showPageLine = () => show?.();

/**
 * The amber line sweeping the window's top edge while the next page loads (#813), hidden for the first 200 ms so a fast
 * page never flashes it. The optimistic value lasts exactly as long as the router's transition: until the next page
 * paints, or a click on the page you're on changes nothing.
 */
export function PageLine() {
  const [pending, setPending] = useOptimistic(false);
  useEffect(() => {
    show = () => setPending(true);
    return () => {
      show = null;
    };
  }, [setPending]);
  if (!pending) return null;
  return (
    <div
      role="progressbar"
      aria-label="Loading the page"
      className="page-line pointer-events-none fixed inset-x-0 top-0 z-50 h-[3px] overflow-hidden print:hidden"
    >
      <div className="h-full w-[30%] animate-busy-sweep bg-primary motion-reduce:w-full motion-reduce:animate-busy-fade" />
    </div>
  );
}
