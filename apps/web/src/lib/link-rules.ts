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


// The link's closing date (#608, ADR 0028 points 2 and 3). The studio picks a day; the link closes at the end of that
// day in the studio's own time zone, stored as the moment it closes (the next day's local midnight). The database
// refuses a date that isn't in the future (share_links_check_closing_date) and treats a passed date as closed.

/** "YYYY-MM-DD" for a moment's day in the time zone this code runs in (the date field's value and its `min`). */
export function dayValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * The moment a link closes when the studio picks `day` ("YYYY-MM-DD" from the date field): the end of that day in the
 * browser's time zone, as an ISO string. Null for anything that isn't a real calendar day.
 */
export function closingMoment(day: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
  const start = new Date(y, mo, d);
  if (start.getFullYear() !== y || start.getMonth() !== mo || start.getDate() !== d) return null;
  return new Date(y, mo, d + 1).toISOString();
}

/** The last day a link is open, as a moment inside it (1 ms before it closes), for "End of Sun, Dec 20" and the field. */
export function lastOpenMoment(closesAt: string): string {
  return new Date(new Date(closesAt).getTime() - 1).toISOString();
}

/** Whether a link with this closing date (or none) has closed at `now`, as the database decides it. */
export function isClosed(closesAt: string | null, now: Date): boolean {
  return closesAt !== null && new Date(closesAt).getTime() <= now.getTime();
}

/**
 * The closing date a Server Action may save: null clears it; otherwise an ISO moment after `now`. Untrusted input:
 * the database checks "in the future" again.
 */
export function checkClosingDate(input: unknown, now: Date): { ok: true; value: string | null } | { ok: false; error: string } {
  if (input === null) return { ok: true, value: null };
  if (typeof input !== "string" || input.length > 40) return { ok: false, error: "Invalid date." };
  const t = Date.parse(input);
  if (Number.isNaN(t)) return { ok: false, error: "Invalid date." };
  if (t <= now.getTime()) return { ok: false, error: CLOSING_DATE_PAST };
  return { ok: true, value: new Date(t).toISOString() };
}

export const CLOSING_DATE_PAST = "Pick today or a later day.";
