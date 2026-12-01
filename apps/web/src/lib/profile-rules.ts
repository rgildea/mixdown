// Profile rules shared by the browser (the profile form) and the server (saveProfile). ADR 0011, #70.
// The database enforces the same bounds with a CHECK constraint.

import { MAX_NAME } from "./comment-rules";

export function checkDisplayName(input: unknown): { name: string } | { error: string } {
  const name = typeof input === "string" ? input.trim() : "";
  if (name.length < 1) return { error: "Enter the name clients will see." };
  if (name.length > MAX_NAME) return { error: `Keep your name under ${MAX_NAME} characters.` };
  return { name };
}

// The studio name clients see (#80). Optional: an empty field clears it (null), and then clients see no studio line.
// The database enforces the same bounds (workspaces_name_check: trimmed, 1 to 100 characters, or null).
export const MAX_STUDIO_NAME = 100;

export function checkStudioName(input: unknown): { name: string | null } | { error: string } {
  if (input !== null && input !== undefined && typeof input !== "string") return { error: "Enter a studio name." };
  const name = (input ?? "").trim();
  if (name.length === 0) return { name: null };
  if (name.length > MAX_STUDIO_NAME) return { error: `Keep the studio name under ${MAX_STUDIO_NAME} characters.` };
  return { name };
}
