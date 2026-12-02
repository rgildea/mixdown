// New-version emails to clients (#262, ADR 0014 point 10): the address rule the browser and the route share. The
// database checks the same rule again (set_version_email), and is the boundary.

export const VERSION_EMAIL_MAX = 254;
/**
 * The basic shape the database also checks: something@something.something, with no spaces and none of the characters
 * that would make it more than one address to a mail library (<>,;"()).
 */
const SHAPE = /^[^@\s<>,;"()]+@[^@\s<>,;"()]+\.[^@\s<>,;"()]+$/;
export const VERSION_EMAIL_INVALID = "Enter an email address like name@example.com.";
export const VERSION_EMAIL_FULL = "This project has reached its limit for email updates.";
/** The database's SQLSTATE for a project already at its cap of 5 addresses. */
export const VERSION_EMAIL_CAP_CODE = "MX429";

/** Trims the typed address and checks it. An empty field means "turn off" (null). */
export function checkVersionEmail(input: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (input === null) return { ok: true, value: null };
  if (typeof input !== "string") return { ok: false, error: VERSION_EMAIL_INVALID };
  const v = input.trim();
  if (v === "") return { ok: true, value: null };
  if (v.length > VERSION_EMAIL_MAX || !SHAPE.test(v)) return { ok: false, error: VERSION_EMAIL_INVALID };
  return { ok: true, value: v };
}

/** Who sees the address and sends the emails: the studio's name, or "your engineer" without one (#80). */
export const senderName = (studio: string | null) => studio ?? "your engineer";
