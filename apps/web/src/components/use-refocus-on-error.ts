import "client-only";
import { useEffect, useRef } from "react";

/**
 * A ref for the field a failed save should hand focus back to (#690, #752), in a form with one field: that's where the
 * person fixes it. It runs after the render that shows the error, so the field's description is already the error. In
 * other forms focus stays on the button, which is `busy` while it saves (#759).
 */
export function useRefocusOnError(error: string | null, pending: boolean) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (error && !pending) ref.current?.focus();
  }, [error, pending]);
  return ref;
}
