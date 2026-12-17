import "client-only";
import { useEffect, useRef } from "react";

/**
 * A ref for the field a failed save should hand focus back to (#690, #752). Clicking a submit button that is disabled
 * while saving drops focus to the top of the page; once the save fails, this puts it back in the field, after the
 * render that shows the error, so the field's description is already the error.
 */
export function useRefocusOnError(error: string | null, pending: boolean) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (error && !pending) ref.current?.focus();
  }, [error, pending]);
  return ref;
}
