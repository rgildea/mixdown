// Profile rules shared by the browser (the profile form) and the server (saveProfile). ADR 0011, #70.
// The database enforces the same bounds with a CHECK constraint.

import { MAX_NAME } from "./comment-rules";

export function checkDisplayName(input: unknown): { name: string } | { error: string } {
  const name = typeof input === "string" ? input.trim() : "";
  if (name.length < 1) return { error: "Enter the name clients will see." };
  if (name.length > MAX_NAME) return { error: `Keep your name under ${MAX_NAME} characters.` };
  return { name };
}
