// The review link's settings (#230), shared by the share card (browser) and its Server Action. The database checks the
// same: share_links.client_message is null or 1 to 500 characters with something besides whitespace.

/** The longest message to the client, in characters (the textarea's maxLength counts the same UTF-16 units). */
export const CLIENT_MESSAGE_MAX = 500;

/**
 * The message to save: trimmed at both ends (line breaks inside kept), null when nothing is left (saving an empty
 * message removes it), or the message to show. Untrusted input: anything but a string is refused.
 */
export function checkClientMessage(input: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (typeof input !== "string") return { ok: false, error: "Invalid message." };
  // Windows line endings from a paste count once, as the textarea shows them.
  const text = input.replace(/\r\n?/g, "\n").trim();
  if (text.length === 0) return { ok: true, value: null };
  if (text.length > CLIENT_MESSAGE_MAX) {
    return { ok: false, error: `Keep the message to ${CLIENT_MESSAGE_MAX} characters or fewer.` };
  }
  return { ok: true, value: text };
}

