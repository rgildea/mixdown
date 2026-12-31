"use client";

import { useImperativeHandle, useLayoutEffect, useRef, type ComponentProps, type Ref } from "react";
import { cx } from "./cx";

/** What a `Dialog`'s ref gives. Close it only through here: a close the app didn't ask for reopens it while `busy`. */
export type DialogHandle = Pick<HTMLDialogElement, "open" | "showModal" | "close">;

/**
 * The app's one modal dialog (#900): a native `<dialog>`, a bottom sheet under 640px. `className` sets its width. Esc (or
 * Android's back) closes it, except while `busy`: it stays until its action ends, so an error is always seen. `onCancel`
 * hears an Esc that isn't refused, and `onClose` each real close, not one that reopens or that was opened again since.
 */
export function Dialog({
  ref,
  busy = false,
  onCancel,
  onClose,
  className,
  ...props
}: Omit<ComponentProps<"dialog">, "ref" | "open"> & { ref: Ref<DialogHandle>; busy?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const asked = useRef(false); // the app called close(), as after a save that worked but is still pending

  useImperativeHandle(
    ref,
    () => ({
      get open() {
        return dialog.current!.open;
      },
      showModal() {
        asked.current = false;
        dialog.current!.showModal();
      },
      close() {
        asked.current = true;
        dialog.current!.close();
      },
    }),
    [],
  );

  // Safari also takes Esc as "stop loading", which cancels the action's request: the save lands, but the dialog shows an
  // error, the next Esc closes it, and the page keeps the old values (#924). Preventing the key itself stops both. On the
  // window, as focus can be outside the dialog: Safari on a Mac doesn't focus a clicked button. A layout effect, so it
  // starts and stops with what the screen shows: a plain effect ran some ms later, and refused an Esc pressed as soon as
  // the action had ended (#971).
  useLayoutEffect(() => {
    if (!busy) return;
    const refuseEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") e.preventDefault();
    };
    window.addEventListener("keydown", refuseEsc, true);
    return () => window.removeEventListener("keydown", refuseEsc, true);
  }, [busy]);

  return (
    <dialog
      ref={dialog}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return; // a cancelled file picker's cancel bubbles here from its input (#906)
        if (busy) e.preventDefault();
        else onCancel?.(e);
      }}
      onClose={(e) => {
        // The event comes some ms after the close. Opened again by then, this news is old: acting on it emptied it (#1008).
        if (e.target === e.currentTarget && e.currentTarget.open) return;
        // A repeated close request (Android's back, say) gets through even when cancel is prevented.
        if (busy && !asked.current) e.currentTarget.showModal();
        else onClose?.(e);
      }}
      className={cx(
        "m-auto max-w-[calc(100%-2rem)] rounded-card border border-line-strong bg-surface-raised p-5 text-foreground shadow-popover backdrop:bg-scrim max-sm:mb-0 max-sm:w-full max-sm:max-w-full max-sm:rounded-b-none",
        className,
      )}
      {...props}
    />
  );
}
