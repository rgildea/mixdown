import "client-only";
import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * False in the server's HTML and until React has hydrated it, then true. For a control whose handler only works once
 * hydrated, such as a file picker: files picked before that never reach `onChange` and are lost without a word (#787).
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
